"""成片质检：ASR 回听（faster-whisper，对比口播文本算字错率）+ 抽帧看字幕和整体画面（codex -i）→ QA 报告。"""
from __future__ import annotations

import difflib
import json
import os
import re
import subprocess
from pathlib import Path

from loguru import logger

from extensions import settings

os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
_PUNCT = re.compile(r"[\s\W_]+", re.U)
_MODEL = {}


_NUM = re.compile(r"[0-9０-９零〇一二两三四五六七八九十百千万亿点.%％]+")


def _norm(t: str) -> str:
    """去标点、转小写；数字串（不论写成 2027 还是 二零二七）统一成一个占位符，只比较“这里有个数”。"""
    return _NUM.sub("#", _PUNCT.sub("", t or "").lower())


def asr_model_name() -> tuple[str, str, str]:
    """(模型, device, compute_type)：.env QA_ASR_MODEL / QA_ASR_DEVICE，默认 small + CPU int8。"""
    name = settings.env("QA_ASR_MODEL") or "small"
    dev = settings.env("QA_ASR_DEVICE") or "cpu"
    return name, dev, ("float16" if dev == "cuda" else "int8")


def transcribe(media: Path, work: Path, lang: str = "zh") -> dict:
    from faster_whisper import WhisperModel
    work.mkdir(parents=True, exist_ok=True)
    wav = work / "final16k.wav"
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(media), "-vn", "-ac", "1", "-ar", "16000",
                    str(wav)], check=True)
    name, dev, ct = asr_model_name()
    key = (name, dev)
    if key not in _MODEL:
        try:
            _MODEL[key] = WhisperModel(name, device=dev, compute_type=ct)
        except Exception as e:
            if dev != "cpu":
                logger.warning(f"[qa] {name}@{dev} 加载失败，改用 CPU：{e}")
                _MODEL[key] = WhisperModel(name, device="cpu", compute_type="int8")
            else:
                raise
    segs, info = _MODEL[key].transcribe(str(wav), language=lang, vad_filter=False,
                                        initial_prompt="以下是普通话的句子。" if lang == "zh" else None)
    segs = list(segs)
    return {"text": "".join(s.text for s in segs).strip(), "model": name, "device": dev,
            "segments": [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text} for s in segs]}


def char_error_rate(ref: str, hyp: str) -> float:
    r, h = _norm(ref), _norm(hyp)
    if not r:
        return 0.0
    sm = difflib.SequenceMatcher(None, r, h, autojunk=False)
    errs = sum(max(i2 - i1, j2 - j1) for op, i1, i2, j1, j2 in sm.get_opcodes() if op != "equal")
    return round(errs / len(r), 4)


def diff_spans(ref: str, hyp: str, limit: int = 12) -> list[str]:
    r, h = _norm(ref), _norm(hyp)
    out = []
    for op, i1, i2, j1, j2 in difflib.SequenceMatcher(None, r, h, autojunk=False).get_opcodes():
        if op != "equal":
            out.append(f"{op}: 「{r[max(0, i1 - 4):i2 + 4]}」→「{h[max(0, j1 - 4):j2 + 4]}」")
        if len(out) >= limit:
            break
    return out


def frame_grid(mp4: Path, duration: float, out_png: Path, n: int = 8) -> Path:
    """均匀抽 n 帧，左上角标秒数，拼成 4 列网格。"""
    ts = [duration * (k + 0.5) / n for k in range(n)]
    inputs, chains = [], []
    for k, t in enumerate(ts):
        inputs += ["-ss", f"{t:.2f}", "-i", str(mp4)]
        dt = (f"drawtext=fontfile='C\\:/Windows/Fonts/arial.ttf':text='{t:.1f}s':x=12:y=12:fontsize=34:"
              "fontcolor=white:box=1:boxcolor=black@0.6")
        chains.append(f"[{k}:v]scale=300:-2,{dt}[v{k}]")
    cols = 4
    h = int(300 * 1920 / 1080) // 2 * 2  # 竖屏每格 300x532
    layout = "|".join(f"{(k % cols) * 300}_{(k // cols) * h}" for k in range(n))
    fc = ";".join(chains) + ";" + "".join(f"[v{k}]" for k in range(n)) + f"xstack=inputs={n}:layout={layout}[out]"
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", *inputs, "-filter_complex", fc, "-map", "[out]",
                    "-frames:v", "1", str(out_png)], check=True)
    return out_png


def run(job, visual: bool = True) -> dict:
    from extensions.llm import codex
    sb, st = job.storyboard, job.state
    final = Path(st.get("final") or job.dir / "final.mp4")
    qa_dir = job.dir / "qa"
    qa_dir.mkdir(exist_ok=True)
    lang = st.get("lang") or sb.get("lang", "zh")
    narration = "".join(s["narration"] for s in sb["segments"])
    out: dict = {"final": str(final)}
    # 1) ASR 回听
    try:
        tr = transcribe(final, qa_dir, lang)
        cer = char_error_rate(narration, tr["text"])
        out["asr"] = {"model": tr["model"], "device": tr["device"], "cer": cer, "pass": cer <= 0.12,
                      "transcript": tr["text"], "diffs": diff_spans(narration, tr["text"])}
    except Exception as e:
        logger.warning(f"[qa] ASR 失败：{e}")
        out["asr"] = {"error": str(e)[:300], "pass": None}
    # 2) 抽帧看字幕/整体
    if visual:
        try:
            dur = float(st.get("duration") or 30)
            grid = frame_grid(final, dur, qa_dir / "final_grid.png")
            schema = json.loads((settings.SCHEMA_DIR / "qa_final.schema.json").read_text(encoding="utf-8"))
            tpl = (settings.PROMPT_DIR / "qa_final.md").read_text(encoding="utf-8")
            prompt = tpl.replace("{n}", "8").replace("{narration}", narration)
            out["visual"] = codex.run_json(prompt, schema, images=[grid], effort="low", log_dir=job.logs, tag="qa_final")
        except Exception as e:
            logger.warning(f"[qa] 成片抽帧检查失败：{e}")
            out["visual"] = {"error": str(e)[:300]}
    kf = job.dir / "qa" / "keyframes.json"
    if kf.exists():
        k = json.loads(kf.read_text(encoding="utf-8"))
        out["keyframes"] = {"major_left": k["major_left"], "fixed": k["fixed"],
                            "explain_avg": k.get("explain_avg"), "explain_low": k.get("explain_low", []),
                            "issues": [{"index": r["index"], "severity": r["severity"], "issues": r["issues"]}
                                       for r in k["final"] if r["severity"] != "none"]}
    rep = json.loads((job.dir / "report.json").read_text(encoding="utf-8")) if (job.dir / "report.json").exists() else {}
    vis = out.get("visual") or {}
    out["pass"] = bool(rep.get("spec", {}).get("pass")) and out["asr"].get("pass") is not False \
        and vis.get("severity") != "major" and out.get("keyframes", {}).get("major_left", 0) == 0
    (qa_dir / "qa.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    (qa_dir / "report.md").write_text(to_markdown(out, rep), encoding="utf-8")
    if rep:
        rep["qa"] = {"pass": out["pass"], "cer": out["asr"].get("cer"), "visual": vis.get("severity"),
                     "score": vis.get("score"), "keyframe_major_left": out.get("keyframes", {}).get("major_left")}
        (job.dir / "report.json").write_text(json.dumps(rep, ensure_ascii=False, indent=1), encoding="utf-8")
    return out


def to_markdown(q: dict, rep: dict) -> str:
    L = [f"# 质检报告：{rep.get('title', '')}", "", f"- 结论：{'✅ 通过' if q['pass'] else '⚠️ 需要处理'}"]
    sp = rep.get("spec", {})
    if sp:
        L.append(f"- 规格：{sp.get('width')}×{sp.get('height')} {sp.get('fps')} {sp.get('duration')}s "
                 f"{'通过' if sp.get('pass') else '不通过'}；响度 {rep.get('loudness', {}).get('measured_lufs')} LUFS")
    a = q.get("asr", {})
    if "cer" in a:
        L.append(f"- 配音回听（{a['model']}@{a['device']}）：字错率 {a['cer'] * 100:.1f}%（≤12% 通过）")
        for d in a.get("diffs", [])[:8]:
            L.append(f"  - {d}")
    elif a.get("error"):
        L.append(f"- 配音回听失败：{a['error']}")
    k = q.get("keyframes")
    if k:
        L.append(f"- 关键帧：自动修复 {len(k['fixed'])} 镜，剩余严重问题 {k['major_left']} 镜")
        if k.get("explain_avg") is not None:
            L.append(f"- 讲解分（1–5，遮住字能否看懂画面）：平均 {k['explain_avg']}"
                     + (f"，偏低的镜头 {', '.join(str(i + 1) for i in k['explain_low'])}" if k.get("explain_low") else ""))
        for r in k["issues"]:
            L.append(f"  - 第 {r['index'] + 1} 镜 [{r['severity']}] " + "；".join(r["issues"]))
    v = q.get("visual") or {}
    if v.get("severity"):
        L.append(f"- 成片画面：{v['severity']}，评分 {v.get('score')}")
        for x in v.get("issues", []):
            L.append(f"  - {x}")
        if v.get("suggestions"):
            L.append("- 建议：")
            L += [f"  - {x}" for x in v["suggestions"]]
    return "\n".join(L) + "\n"
