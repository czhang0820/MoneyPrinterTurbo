"""HyperFrames 渲染封装：单镜头卡片渲染 + 总时间线合成 + 混音与响度统一。

- 每个 HyperFrames 工程是一个独立目录（index.html + gsap.min.js + 素材），渲染完可在 Studio 打开复查
- 总时间线：各镜头 MP4（muted <video>）+ 混好的音轨（<audio>）+ 逐词字幕 + 转场
- 响度：ffmpeg 两遍 loudnorm 到 -14 LUFS / -1.5 dBTP，HyperFrames 渲染后复测，偏差 >1 LU 再修正
"""
from __future__ import annotations

import html
import json
import re
import shutil
import subprocess
from pathlib import Path

from jinja2 import Environment, FileSystemLoader, StrictUndefined
from loguru import logger

from extensions import settings

HERE = Path(__file__).resolve().parent
TPL_DIR = HERE / "templates"
GSAP = HERE / "node_modules" / "gsap" / "dist" / "gsap.min.js"
TARGET_LUFS = -14.0
TARGET_TP = -1.5


class RenderError(RuntimeError):
    pass


def _hl(text: str, words=None) -> str:
    out = html.escape(text or "")
    for w in sorted([w for w in (words or []) if w], key=len, reverse=True):
        ew = html.escape(w)
        out = out.replace(ew, f"<em>{ew}</em>", 1)
    return out


_env = Environment(loader=FileSystemLoader(str(TPL_DIR)), undefined=StrictUndefined, autoescape=False)
_env.filters["hl"] = _hl


class _D(dict):
    """让模板里 spec.xxx 缺省时返回空而不是报错。"""
    def __getattr__(self, k):
        v = self.get(k)
        return _D(v) if isinstance(v, dict) else v


def _project(dirpath: Path) -> Path:
    dirpath.mkdir(parents=True, exist_ok=True)
    shutil.copy2(GSAP, dirpath / "gsap.min.js")
    (dirpath / "hyperframes.json").write_text(json.dumps({"paths": {"assets": "assets"}}), encoding="utf-8")
    return dirpath


def run_render(project_dir: Path, out_mp4: Path, quality: str = "standard", timeout: int = 1800) -> Path:
    settings.ffmpeg_dir()  # 确保 ffmpeg 在 PATH
    out_mp4 = Path(out_mp4).resolve()
    out_mp4.parent.mkdir(parents=True, exist_ok=True)
    cmd = [settings.hyperframes_bin(), "render", str(project_dir), "-o", str(out_mp4), "-q", quality]
    proc = subprocess.run(cmd, capture_output=True, timeout=timeout, cwd=str(project_dir))
    log = (proc.stdout + proc.stderr).decode("utf-8", "replace")
    (project_dir / "render.log").write_text(log, encoding="utf-8")
    if proc.returncode != 0 or not out_mp4.exists():
        raise RenderError(f"HyperFrames 渲染失败 rc={proc.returncode}: {log[-1200:]}")
    return out_mp4


def first_frame(mp4: Path, png: Path, at: float = 0.6) -> Path:
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-ss", f"{at}", "-i", str(mp4),
                    "-frames:v", "1", str(png)], check=True)
    return png


# ---------------- 单镜头：motion 卡片 ----------------

def render_card(spec: dict, style: dict, duration: float, work_dir: Path, out_mp4: Path,
                W: int = 1080, H: int = 1920, fps: int = 30, quality: str = "standard") -> Path:
    spec = _D(spec)
    layout = (spec.get("layout") or "card").lower()
    if layout == "sources":  # 来源卡 = 紧凑列表
        # 日期（连同前面的 ·）不许断行，否则 2026-07-01 会在连字符处折开：
        # 文字会被转义，不能插标签，改用不可见的禁止断行字符（U+2060 词连接符、U+00A0 不断行空格）
        def _keep(m):
            return " ·\u00a0" + m.group(2).replace("-", "\u2060-\u2060") if m.group(1) else m.group(2).replace("-", "\u2060-\u2060")
        items = [re.sub(r"(\s*·\s*)?(\d{4}-\d{2}-\d{2})", _keep, str(it)) for it in (spec.get("items") or [])]
        spec = _D({**spec, "items": items, "kicker": spec.get("kicker") or "信息来源",
                   "heading": spec.get("heading") or "以上信息来自"})
        layout = "points"
    heading = spec.get("heading") or ""
    n = len(heading)
    heading_size = 112 if n <= 8 else 96 if n <= 14 else 80 if n <= 24 else 66
    if layout in ("hook", "title", "stat") and n <= 10:
        heading_size = 140
    if W > H:
        heading_size = int(heading_size * 0.8)
    # 按可用宽度收缩，避免短标题折行后只剩 1~2 个字
    avail = W - 180
    n_eff = sum(1 if _CJK.search(ch) or ch in "，。？！：" else 0.58 for ch in heading) or 1
    if n_eff * heading_size > avail:
        one_line = int(avail / n_eff)
        if one_line >= 80:
            heading_size = one_line
        else:
            lines = -(-n_eff * heading_size // avail)
            per_line = n_eff / lines
            heading_size = min(heading_size, int(avail / (per_line + 0.5)))
    if layout == "points":
        heading_size = min(heading_size, 84)
    safe_top = int(H * 0.09)
    safe_h = int(H * (0.62 if H > W else 0.70))
    proj = _project(Path(work_dir))
    s = _D(style)
    page = _env.get_template("motion_card.html.j2").render(
        W=W, H=H, D=round(duration, 3), FPS=fps, s=s, spec=spec, layout=layout,
        heading_size=heading_size, safe_top=safe_top, safe_h=safe_h,
        enter_json=json.dumps(s.motion.get("enter", "rise")),
        ease_json=json.dumps(s.motion.get("ease", "power3.out")),
    )
    (proj / "index.html").write_text(page, encoding="utf-8")
    return run_render(proj, out_mp4, quality=quality)


def panel_layout(spec: dict, style: dict, W: int, H: int) -> dict:
    """面板类镜头（chart / code / clip）的版式：标题字号、内容区位置（避开底部字幕区）。"""
    heading = spec.get("heading") or ""
    kicker = spec.get("kicker") or ""
    pad = 70 if H > W else 120
    avail = W - 2 * pad
    n_eff = sum(1 if _CJK.search(ch) or ch in "，。？！：" else 0.58 for ch in heading) or 0
    size = 76 if n_eff <= 11 else 64 if n_eff <= 16 else 56
    if W > H:
        size = int(size * 0.85)
    lines = max(1, -(-int(n_eff * size) // avail)) if heading else 0
    safe_top = int(H * (0.075 if H > W else 0.06))
    head_h = (60 if kicker else 0) + int(lines * size * 1.2)
    body_top = safe_top + head_h + (80 if head_h else 0)
    cap_top = int(H * float((style.get("captions") or {}).get("position_pct", 78)) / 100)
    body_bottom = (cap_top - 90) if H > W else int(H * 0.80)
    note = spec.get("note") or spec.get("source") or ""
    if note:
        body_bottom -= 60
    body_bottom -= int(spec.get("_reserve_bottom") or 0)  # 角色头像等叠加物占用的底部空间
    return dict(pad=pad, heading_size=size, safe_top=safe_top, body_top=body_top,
                body_h=max(300, body_bottom - body_top), body_w=avail, heading=heading, kicker=kicker,
                highlight=spec.get("highlight") or [], note=note)


def render_panel(template: str, spec: dict, style: dict, duration: float, work_dir: Path, out_mp4: Path,
                 W: int = 1080, H: int = 1920, fps: int = 30, quality: str = "standard",
                 files: dict | None = None, **ctx) -> Path:
    """渲染继承 panel.html.j2 的模板；files={项目内文件名: 源路径} 会被复制进项目。"""
    proj = _project(Path(work_dir))
    for name, src in (files or {}).items():
        shutil.copy2(src, proj / name)
    lay = panel_layout(spec, style, W, H)
    lay.update(ctx)
    page = _env.get_template(template).render(W=W, H=H, D=round(duration, 3), FPS=fps, s=_D(style),
                                              spec=_D(spec), **lay)
    (proj / "index.html").write_text(page, encoding="utf-8")
    return run_render(proj, out_mp4, quality=quality)


# ---------------- 字幕分组 ----------------

_CJK = re.compile(r"[㐀-鿿]")
_HARD_P = "。！？!?；;…"
_SOFT_P = "，,、：:"


def caption_groups(words: list[dict], max_chars: int = 12, gap: float = 0.35, hard_max: int | None = None) -> list[dict]:
    """把词级时间戳切成字幕行：超长、停顿、换段时断开。hard_max：一行物理上放得下的最多字数（超过会被浏览器折行）。"""
    def wlen(t):
        return len(t) if _CJK.search(t) else max(1, round(len(t) / 2.2))

    words = [w for w in words if w["text"].strip()]
    # 每个词到下一个标点（含本词）的剩余长度，用于避免行尾只剩 1~2 个字
    rest = [0] * len(words)
    acc = 0
    for k in range(len(words) - 1, -1, -1):
        if words[k].get("punct") or (k + 1 < len(words) and words[k + 1].get("seg") != words[k].get("seg")):
            acc = 0
        acc += wlen(words[k]["text"].strip())
        rest[k] = acc
    hard = hard_max or max_chars + 2
    soft = min(max_chars, hard)

    def line_limit(length: int, r: int) -> int:
        """本行最多放几个字：剩下的分句放得下就整句放；放不下就按需要的行数均分（避免末行只剩一两个字）。"""
        if length + r <= min(max_chars + 2, hard):
            return length + r
        if length == 0:
            n = -(-r // soft)
            return min(hard, -(-r // n) + 1)
        return soft

    groups, cur, length, limit = [], [], 0, 0
    for k, w in enumerate(words):
        t = w["text"].strip()
        wl = wlen(t)
        prev_p = cur[-1].get("punct", "") if cur else ""
        if cur and prev_p:  # 跨分句继续同一行：按新分句重算上限
            limit = max(length, line_limit(length, rest[k]))
        new_line = cur and (length + wl > limit or w["start"] - cur[-1]["end"] > gap
                            or w.get("seg") != cur[-1].get("seg")
                            or prev_p in _HARD_P and prev_p
                            or (prev_p and prev_p in _SOFT_P and length >= max_chars * 0.45))
        if new_line:
            groups.append(cur)
            cur, length = [], 0
        if not cur:
            limit = line_limit(0, rest[k])
        cur.append({**w, "text": html.escape(t)})
        length += wl
    if cur:
        groups.append(cur)
    out = []
    for i, g in enumerate(groups):
        nxt = groups[i + 1][0]["start"] if i + 1 < len(groups) else g[-1]["end"] + 0.6
        out.append({"start": round(g[0]["start"], 3),
                    "end": round(max(g[-1]["end"] + 0.05, min(g[-1]["end"] + 0.35, nxt - 0.02)), 3),
                    "words": [{"text": w["text"], "start": w["start"], "end": w["end"]} for w in g]})
    return out


# ---------------- 混音与响度 ----------------

def _loudnorm_measure(path: Path, extra_filter: str = "") -> dict:
    af = (extra_filter + "," if extra_filter else "") + f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA=11:print_format=json"
    p = subprocess.run([settings.ffmpeg(), "-hide_banner", "-nostats", "-i", str(path), "-af", af,
                        "-f", "null", "-"], capture_output=True, text=True, encoding="utf-8", errors="replace")
    txt = p.stderr
    j = txt[txt.rfind("{"): txt.rfind("}") + 1]
    return json.loads(j)


def measure_lufs(path: Path) -> float:
    return float(_loudnorm_measure(path)["input_i"])


def mix_audio(voice: Path, bgm: Path | None, out: Path, duration: float, bgm_db: float = -22) -> Path:
    """配音 + BGM（侧链压缩避让人声）→ 两遍 loudnorm 到 -14 LUFS → 48k AAC。"""
    ff = settings.ffmpeg()
    pre = out.with_name("mix_pre.wav")
    if bgm and Path(bgm).exists():
        fc = (f"[1:a]aloop=loop=-1:size=2e9,atrim=0:{duration},volume={bgm_db}dB,"
              f"afade=t=in:d=1,afade=t=out:st={max(0, duration - 1.5)}:d=1.5[b];"
              f"[0:a]apad=whole_dur={duration},asplit=2[v][sc];"
              f"[b][sc]sidechaincompress=threshold=0.03:ratio=6:attack=20:release=350[bd];"
              f"[v][bd]amix=inputs=2:duration=first:normalize=0[m]")
        cmd = [ff, "-y", "-loglevel", "error", "-i", str(voice), "-i", str(bgm),
               "-filter_complex", fc, "-map", "[m]", "-ar", "48000", "-ac", "2", str(pre)]
    else:
        cmd = [ff, "-y", "-loglevel", "error", "-i", str(voice), "-af", f"apad=whole_dur={duration}",
               "-ar", "48000", "-ac", "2", str(pre)]
    subprocess.run(cmd, check=True)
    m = _loudnorm_measure(pre)
    ln = (f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA=11:measured_I={m['input_i']}:"
          f"measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:"
          f"offset={m['target_offset']}:linear=true")
    subprocess.run([ff, "-y", "-loglevel", "error", "-i", str(pre), "-af", ln, "-ar", "48000",
                    "-c:a", "aac", "-b:a", "192k", "-t", f"{duration}", str(out)], check=True)
    pre.unlink(missing_ok=True)
    return out


def fix_final_loudness(mp4: Path) -> dict:
    """复测成片响度；偏差 >1 LU 时只重做音轨（视频流直接拷贝）。"""
    lufs = measure_lufs(mp4)
    info = {"measured_lufs": round(lufs, 2), "corrected": False}
    if abs(lufs - TARGET_LUFS) > 1.0:
        m = _loudnorm_measure(mp4)
        ln = (f"loudnorm=I={TARGET_LUFS}:TP={TARGET_TP}:LRA=11:measured_I={m['input_i']}:"
              f"measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}:measured_thresh={m['input_thresh']}:"
              f"offset={m['target_offset']}:linear=true")
        tmp = mp4.with_name(mp4.stem + "_ln.mp4")
        subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(mp4), "-c:v", "copy",
                        "-af", ln, "-ar", "48000", "-c:a", "aac", "-b:a", "192k", str(tmp)], check=True)
        tmp.replace(mp4)
        info.update(corrected=True, final_lufs=round(measure_lufs(mp4), 2))
    return info


# ---------------- 总时间线 ----------------

def compose(shots: list[dict], audio: Path, words: list[dict], style: dict, duration: float,
            work_dir: Path, out_mp4: Path, W: int = 1080, H: int = 1920, fps: int = 30,
            quality: str = "standard", progress: bool = True) -> Path:
    """shots: [{video, start, duration}]，按时间顺序；words: 全局时间的词（含 seg 字段）。"""
    proj = _project(Path(work_dir))
    assets = proj / "assets"
    assets.mkdir(exist_ok=True)
    s = _D(style)
    tr = {"type": s.transition.get("type", "fade"), "duration": float(s.transition.get("duration", 0.35))}
    shot_list = []
    for i, sh in enumerate(shots):
        dst = assets / f"shot{i:02d}.mp4"
        shutil.copy2(sh["video"], dst)
        last = i == len(shots) - 1
        span = sh["duration"] + (0 if last else tr["duration"])
        shot_list.append({"src": f"assets/{dst.name}", "start": round(sh["start"], 3),
                          "span": round(min(span, duration - sh["start"]), 3)})
    shutil.copy2(audio, assets / "mix.m4a")
    c = s.captions
    fs = float(c.get("font_size", 62))
    hard = max(6, int((W - 140) // (fs + 2)))  # 字幕区宽 W-140，中文每字约 font_size+2 像素
    groups = caption_groups(words, min(int(c.get("max_chars", 12)), hard), hard_max=hard)
    cap_top = int(H * float(c.get("position_pct", 78)) / 100)
    page = _env.get_template("master.html.j2").render(
        W=W, H=H, D=round(duration, 3), FPS=fps, s=s, c=c, skin=_D(style.get("skin") or {}), shots=shot_list, cap_top=cap_top,
        audio_src="assets/mix.m4a", progress=progress,
        shots_json=json.dumps(shot_list), groups_json=json.dumps(groups, ensure_ascii=False),
        transition_json=json.dumps(tr),
    )
    (proj / "index.html").write_text(page, encoding="utf-8")
    (proj / "captions.json").write_text(json.dumps(groups, ensure_ascii=False, indent=1), encoding="utf-8")
    run_render(proj, out_mp4, quality=quality)
    return out_mp4
