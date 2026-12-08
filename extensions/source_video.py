"""上传视频的画面分析：镜头切换检测 → 每个场景抽帧拼成带时间码的缩略图墙 → Codex 看图写场景表。

产物（任务目录 input/）：
  source.json   {path, duration, width, height, has_video, scenes[{id, start, end, desc, quality}], transcript[{start,end,text}]}
  sheets/sheet_*.png   缩略图墙（每张 12 格，左上角标 #编号 和时间）
storyboard 用 for_prompt(source) 生成场景表，source 工具按 start/end 剪片段或截图。
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

from loguru import logger

from extensions import settings

MAX_SCENES = 36
MIN_SCENE = 1.0
MAX_SCENE = 10.0
GRID = (4, 3)  # 每张缩略图墙 4 列 3 行


def probe(path: str | Path) -> dict:
    out = subprocess.run([settings.ffprobe(), "-v", "error", "-show_entries",
                          "stream=codec_type,width,height:format=duration", "-of", "json", str(path)],
                         capture_output=True, check=True).stdout
    d = json.loads(out)
    v = next((s for s in d.get("streams", []) if s.get("codec_type") == "video"), None)
    return {"duration": float(d.get("format", {}).get("duration") or 0), "has_video": bool(v),
            "width": int(v["width"]) if v else 0, "height": int(v["height"]) if v else 0,
            "has_audio": any(s.get("codec_type") == "audio" for s in d.get("streams", []))}


def _cuts(path: Path, threshold: float = 0.3) -> list[float]:
    proc = subprocess.run([settings.ffmpeg(), "-hide_banner", "-i", str(path), "-an", "-vf",
                           f"scale=320:-2,select='gt(scene,{threshold})',showinfo", "-f", "null", "-"],
                          capture_output=True)
    err = proc.stderr.decode("utf-8", "replace")
    return [float(m) for m in re.findall(r"pts_time:([0-9.]+)", err)]


def scenes(path: Path, duration: float) -> list[dict]:
    """镜头切换点 → 场景；太短的并到前一个，太长的按 ~8 秒切开，总数控制在 MAX_SCENES。"""
    bounds = [0.0] + [t for t in _cuts(path) if 0.3 < t < duration - 0.3] + [duration]
    sc = []
    for a, b in zip(bounds, bounds[1:]):
        if sc and b - a < MIN_SCENE:
            sc[-1][1] = b
        elif b - a > MAX_SCENE:
            n = int(-(-(b - a) // 8))
            step = (b - a) / n
            sc += [[a + k * step, a + (k + 1) * step] for k in range(n)]
        else:
            sc.append([a, b])
    while len(sc) > MAX_SCENES:  # 合并最短的相邻两段
        k = min(range(len(sc) - 1), key=lambda i: sc[i + 1][1] - sc[i][0])
        sc[k:k + 2] = [[sc[k][0], sc[k + 1][1]]]
    return [{"id": i + 1, "start": round(a, 2), "end": round(b, 2)} for i, (a, b) in enumerate(sc)]


def _ts(t: float) -> str:
    return f"{int(t // 60):02d}:{t % 60:04.1f}"


def frame_at(path: str | Path, t: float, out_png: Path, width: int | None = None) -> Path:
    vf = ["-vf", f"scale={width}:-2"] if width else []
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-ss", f"{max(0.0, t):.3f}", "-i", str(path),
                    "-frames:v", "1", *vf, str(out_png)], check=True)
    return out_png


def contact_sheets(path: Path, sc: list[dict], out_dir: Path, tw: int = 360) -> list[Path]:
    from PIL import Image, ImageDraw, ImageFont
    out_dir.mkdir(parents=True, exist_ok=True)
    thumbs = []
    for s in sc:
        png = out_dir / f"t{s['id']:03d}.jpg"
        if not png.exists():
            frame_at(path, (s["start"] + s["end"]) / 2, png, tw)
        thumbs.append(png)
    try:
        font = ImageFont.truetype("msyhbd.ttc", 22)
    except Exception:
        font = ImageFont.load_default()
    per = GRID[0] * GRID[1]
    sheets = []
    for k in range(0, len(thumbs), per):
        ims = [Image.open(p).convert("RGB") for p in thumbs[k:k + per]]
        th = max(im.height for im in ims)
        sheet = Image.new("RGB", (GRID[0] * (tw + 8) + 8, ((len(ims) - 1) // GRID[0] + 1) * (th + 8) + 8), "#222")
        d = ImageDraw.Draw(sheet)
        for n, (im, s) in enumerate(zip(ims, sc[k:k + per])):
            x, y = 8 + (n % GRID[0]) * (tw + 8), 8 + (n // GRID[0]) * (th + 8)
            sheet.paste(im, (x, y))
            label = f"#{s['id']} {_ts(s['start'])}-{_ts(s['end'])}"
            d.rectangle([x, y, x + d.textlength(label, font=font) + 12, y + 30], fill="#000000")
            d.text((x + 6, y + 3), label, fill="#ffd400", font=font)
        p = out_dir / f"sheet_{k // per + 1}.png"
        sheet.save(p)
        sheets.append(p)
    return sheets


SCHEMA = {"type": "object", "additionalProperties": False, "required": ["scenes"],
          "properties": {"scenes": {"type": "array", "items": {
              "type": "object", "additionalProperties": False, "required": ["id", "desc", "quality"],
              "properties": {"id": {"type": "integer"}, "desc": {"type": "string"},
                             "quality": {"type": "string", "enum": ["good", "ok", "bad"]}}}}}}


def describe(sheets: list[Path], sc: list[dict], transcript: list[dict], log_dir: Path | None) -> dict[int, dict]:
    from extensions.llm import codex
    tr = "\n".join(f"[{_ts(t['start'])}-{_ts(t['end'])}] {t['text']}" for t in transcript)[:4000]
    prompt = (
        "下面几张图是一段视频的缩略图墙：每格是一个场景的中间帧，左上角黄字是“#场景编号 开始-结束时间”。\n"
        "请逐个场景写一句中文描述（≤ 40 字）：画面里是什么（人物/物体/动作/场景/屏幕内容/字幕文字），"
        "便于剪辑时按内容挑片段。quality：画面清晰、有信息量 = good；一般 = ok；黑屏/模糊/转场/纯字幕卡 = bad。\n"
        f"场景编号：{', '.join(str(s['id']) for s in sc)}。每个编号都要写。\n"
        + (f"\n这段视频的语音转写（供理解画面，不要照抄）：\n{tr}\n" if tr else ""))
    res = codex.run_json(prompt, SCHEMA, images=sheets, effort="low", log_dir=log_dir, tag="source_scenes")
    return {int(s["id"]): s for s in res["scenes"]}


def analyze(path: str | Path, work_dir: Path, transcript: list[dict] | None = None,
            log_dir: Path | None = None) -> dict:
    path = Path(path)
    work_dir.mkdir(parents=True, exist_ok=True)
    info = probe(path)
    out = {"path": str(path), **info, "scenes": [], "transcript": transcript or []}
    if info["has_video"] and info["duration"] > 0:
        sc = scenes(path, info["duration"])
        sheets = contact_sheets(path, sc, work_dir / "sheets")
        try:
            desc = describe(sheets, sc, transcript or [], log_dir)
        except Exception as e:  # 看图失败不影响转写：场景只有时间没有描述
            logger.warning(f"[source] 场景描述失败：{e}")
            desc = {}
        for s in sc:
            d = desc.get(s["id"], {})
            s.update(desc=d.get("desc", ""), quality=d.get("quality", "ok"))
        out["scenes"] = sc
        out["sheets"] = [str(p) for p in sheets]
    (work_dir / "source.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    logger.info(f"[source] {path.name}：{info['duration']:.1f}s，{len(out['scenes'])} 个场景")
    return out


def load(job) -> dict | None:
    f = job.dir / "input" / "source.json"
    if not f.exists():
        return None
    d = json.loads(f.read_text(encoding="utf-8"))
    return d if d.get("has_video") and d.get("scenes") and Path(d["path"]).exists() else None


def for_prompt(src: dict, lang: str = "zh") -> str:
    """写进分镜提示词的素材说明（场景表 + 带时间的转写）。"""
    W, H = src["width"], src["height"]
    orient = "横屏" if W > H * 1.1 else ("竖屏" if H > W * 1.1 else "方形")
    lines = [f"- #{s['id']} {s['start']:.1f}–{s['end']:.1f}s {'' if s['quality'] != 'bad' else '（画面差，别用）'}{s['desc']}"
             for s in src["scenes"]]
    tr = "\n".join(f"  [{t['start']:.1f}–{t['end']:.1f}s] {t['text']}" for t in src.get("transcript", []))
    return (
        f"13. 用户上传了一段视频（{src['duration']:.0f} 秒，{orient} {W}×{H}），这是本条视频最重要的画面素材。"
        "用 source 工具直接使用原视频画面：\n"
        "   - 大约一半到三分之二的镜头用 source；口播讲到原视频里的东西时，就剪对应场景给观众看（start/end 用下表的时间，可以取场景里的一小段）。\n"
        + ("   - 原视频和成片都是竖屏：source 一律 layout=full 铺满。\n" if H > W * 1.1 else
           "   - 横屏素材：要铺满就 layout=full（上下用模糊背景补满）；要配标题强调就 layout=panel。\n") +
        "   - 片段时长尽量 ≥ 这一镜口播时长（不够会放慢/定格补足）；同一段画面不要重复用。\n"
        "   - 需要停下来细看（图表、屏幕、细节）时用 mode=still 截一帧做推近镜头，并给出截图时间 t。\n"
        "   - 原视频没拍到的内容（原理、数据、对比）再用其他工具补充。\n"
        "   场景表（时间单位：秒）：\n" + "\n".join(lines)
        + (f"\n   原视频语音转写（带时间，帮助定位画面）：\n{tr[:5000]}" if tr else ""))
