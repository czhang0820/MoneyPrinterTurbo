"""儿歌动画接入 Job：job.json output="kidsong"，input={kind:"kidsong", path, lyrics, title, trim}。

步骤：kid_audio（裁剪/分离/降噪/对歌词）→ kid_plan（导演方案）→ kid_scenes（各段动画）/ kid_section:<i>（单段重做）
→ kid_compose（合成卡拉OK成片 + report.json）。工作目录 <任务>/kidsong/，成片 <任务>/final.mp4。
两种模式：sprite（默认，sprite.py：生图出动作序列帧 + 代码合成）和 code（director.py：Codex 写 kidkit 场景脚本）。
方案 plan.json 带 mode="sprite" 的走序列帧；旧方案（没有 mode）走 code。新方案的模式取 job.json kid_mode，否则 .env KIDSONG_MODE，默认 sprite。
序列帧模式多一个步骤 kid_sheet:<id>（重画某张动作图）。
"""
from __future__ import annotations

import json
import time
from datetime import datetime
from pathlib import Path

from extensions import settings
from extensions.kidsong import director, sprite

STEP_NAMES = {"kid_audio": "处理音频（裁剪/人声分离/降噪/对歌词）", "kid_plan": "导演方案", "kid_scenes": "生成各段动画",
              "kid_compose": "合成成片", "kid_revise": "按意见改方案", "kid_sheet": "重画动作图"}


def mode(job) -> str:
    """当前任务用哪种动画模式：已有方案看方案，没有方案看任务设置。"""
    p = plan(job)
    if p:
        return "sprite" if p.get("mode") == "sprite" else "code"
    m = job.state.get("kid_mode") or settings.env("KIDSONG_MODE") or "sprite"
    return "code" if m == "code" else "sprite"


def work(job) -> Path:
    return job.dir / "kidsong"


def song(job) -> dict | None:
    p = work(job) / "song.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def plan(job) -> dict | None:
    p = work(job) / "plan.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def sections(job) -> list[dict]:
    """各段当前的渲染结果（有缓存的才有 video）。"""
    s, p = song(job), plan(job)
    if not (s and p):
        return []
    if p.get("mode") == "sprite":
        return sprite.sections_status(s, p, work(job))
    out = []
    for i, sec in enumerate(p["sections"]):
        dur = sec["end"] - sec["start"] + (director.TAIL if i < len(p["sections"]) - 1 else 0)
        from extensions.kidsong import scene as kscene
        part = kscene.section_song(s, sec["start"], sec["start"] + dur)
        d = work(job) / "scenes" / f"{i:02d}_{director._section_key(p, sec, part, dur)}"
        out.append({"dir": d, "video": d / "final.mp4" if (d / "final.mp4").exists() else None,
                    "failed": (d / "FAILED").read_text(encoding="utf-8") if (d / "FAILED").exists() else "",
                    "warning": (d / "layout_warning.txt").exists(),
                    "preview": sorted(d.glob("pre*/pre_1.png"))[-1] if list(d.glob("pre*/pre_1.png")) else None})
    return out


def run(job, step: str, **kw) -> None:
    st = job.state
    inp = st.get("input") or {}
    w = work(job)
    if step == "kid_audio":
        from extensions.kidsong import audio
        s = audio.process(Path(inp["path"]), w, inp.get("lyrics", ""), tuple(inp["trim"]) if inp.get("trim") else None)
        job.update(duration=s["duration"], title=st.get("title") or inp.get("title") or "")
    elif step == "kid_plan":
        s = song(job) or (run(job, "kid_audio") or song(job))
        fn = sprite.plan if mode(job) == "sprite" else director.plan
        p = fn(s, inp.get("title", ""), w, job.logs, force=bool(kw.get("force")))
        job.update(title=p["title"])
    elif step == "kid_revise":
        s, p = song(job), plan(job)
        p = (sprite.revise if p.get("mode") == "sprite" else director.revise)(s, p, kw.get("feedback", ""), w, job.logs)
        job.update(title=p["title"])
    elif step == "kid_scenes":
        s, p = song(job), plan(job)
        n = len(p["sections"])
        done = []
        if p.get("mode") == "sprite":
            frac = [0.0]

            def prog_a(f):
                frac[0] = f
                job.update(progress=round(0.6 * frac[0] + 0.4 * len(done) / n, 2))

            def prog(i):
                done.append(i)
                job.update(progress=round(0.6 * frac[0] + 0.4 * len(done) / n, 2))
            # 素材和分段边画边合成（sprite.render_all 内部流水线）
            sprite.render_all(s, p, w, job.logs, on_done=prog, on_asset_progress=prog_a)
        else:
            def prog(i):
                done.append(i)
                job.update(progress=round(len(done) / n, 2))
            director.render_all(s, p, w, job.logs, on_done=prog)
    elif step.startswith("kid_section:"):
        i = int(step.split(":")[1])
        p = plan(job)
        if p.get("mode") == "sprite":
            sprite.render_all(song(job), p, w, job.logs, only=[i], force=True)
        else:
            director.render_section(song(job), p, i, w, job.logs, force=True)
    elif step.startswith("kid_sheet:"):
        sid = step.split(":", 1)[1]
        sprite.assets(plan(job), w, job.logs, force_sheets=[sid])
    elif step == "kid_compose":
        compose(job, kw.get("quality", "standard"))
    else:
        raise ValueError(f"未知步骤 {step}")


def compose(job, quality: str = "standard") -> dict:
    from extensions.pipeline_checks import spec_check
    from renderers.hyperframes import hf
    t0 = time.time()
    s, p = song(job), plan(job)
    sp_mode = p.get("mode") == "sprite"
    shots = (sprite.render_all if sp_mode else director.render_all)(s, p, work(job), job.logs)  # 全部有缓存时只是取路径
    final = job.dir / "final.mp4"
    loud = director.compose(s, p, shots, work(job), final, quality)
    spec = spec_check(final, director.W, director.H, s["duration"])
    hf.first_frame(final, job.dir / "cover.png", at=min(3.0, s["duration"] / 3))
    report = {"task_id": job.id, "title": p["title"], "genre": "kids_song", "style": "kids_song",
              "duration": s["duration"], "loudness": loud, "spec": spec,
              "audio": {"source_duration": s["source_duration"], "region": s["region"], "tempo": s["tempo"],
                        "lines": len(s["lines"])},
              "segments": [{"id": f"s{i + 1}", "start": sec["start"], "duration": round(sec["end"] - sec["start"], 3),
                            "tool": "sprite" if sp_mode else "kidkit", "requested_tool": "sprite" if sp_mode else "kidkit",
                            "errors": []}
                           for i, sec in enumerate(p["sections"])],
              "final": str(final), "compose_s": round(time.time() - t0, 1),
              "finished": datetime.now().isoformat(timespec="seconds")}
    (job.dir / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=1), encoding="utf-8")
    hist = job.state.get("history", [])
    hist.append({"style": "kids_song", "final": str(final), "at": report["finished"]})
    job.update(final=str(final), history=hist[-20:])
    return report
