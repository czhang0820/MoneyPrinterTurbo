"""关键帧自检：每镜抽 3 帧拼成一张图 → codex -i 看图打分 → major 问题按建议改参数或换成文字卡重渲（最多 N 轮）。"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

from loguru import logger

from extensions import settings

CHUNK = 8  # 每次 codex 调用最多几张图


def _fill(tpl: str, **kw) -> str:
    for k, v in kw.items():
        tpl = tpl.replace("{" + k + "}", str(v))
    return tpl


def shot_sheet(video: str, duration: float, out_png: Path, width: int = 360) -> Path:
    """同一镜头 3 个时间点并排。"""
    ts = [duration * 0.2, duration * 0.6, max(0.05, duration - 0.15)]
    inputs, chains = [], []
    for k, t in enumerate(ts):
        inputs += ["-ss", f"{t:.2f}", "-i", video]
        chains.append(f"[{k}:v]scale={width}:-2,setsar=1[v{k}]")
    fc = ";".join(chains) + ";[v0][v1][v2]hstack=inputs=3[out]"
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", *inputs, "-filter_complex", fc, "-map", "[out]",
                    "-frames:v", "1", str(out_png)], check=True)
    return out_png


def check(job, indexes: list[int] | None = None, log_tag: str = "qa_keyframes") -> list[dict]:
    """返回每镜 {index, severity, issues, fix, visual_spec_json}。"""
    from extensions.llm import codex
    sb, tl, style = job.storyboard, job.timeline, job.style()
    W, H = job.size()
    qa_dir = job.dir / "qa"
    qa_dir.mkdir(exist_ok=True)
    idx = indexes if indexes is not None else list(range(len(tl)))
    schema = json.loads((settings.SCHEMA_DIR / "qa_keyframes.schema.json").read_text(encoding="utf-8"))
    tpl = (settings.PROMPT_DIR / "qa_keyframes.md").read_text(encoding="utf-8")
    results = []
    for c0 in range(0, len(idx), CHUNK):
        part = idx[c0:c0 + CHUNK]
        imgs, lines = [], []
        for n, i in enumerate(part):
            vis = tl[i].get("visual") or {}
            if not vis.get("video"):
                continue
            png = shot_sheet(vis["video"], tl[i]["duration"], qa_dir / f"shot_{sb['segments'][i]['id']}.png")
            imgs.append(png)
            seg = sb["segments"][i]
            lines.append(f"- 图 {len(imgs)}（index={i}）工具={vis.get('tool')} 大字=「{seg.get('on_screen_text', '')}」 "
                         f"口播=「{seg.get('narration', '')}」 设计=「{seg.get('screen', '')}」 visual_spec={json.dumps(seg.get('visual_spec', {}), ensure_ascii=False)[:600]}")
        if not imgs:
            continue
        prompt = _fill(tpl, style_name=style.get("name", ""), style_id=style["id"], W=W, H=H, shots="\n".join(lines))
        try:
            res = codex.run_json(prompt, schema, images=imgs, effort="low", log_dir=job.logs, tag=f"{log_tag}_{c0}")
        except Exception as e:
            logger.warning(f"[qa] 关键帧检查失败：{e}")
            continue
        valid = set(part)
        results += [r for r in res["shots"] if r["index"] in valid]
    return results


def run(job, rounds: int = 1) -> dict:
    """检查 → 修 major → 复查修过的镜头。结果写 qa/keyframes.json。"""
    from extensions.visuals.base import FALLBACKS
    history = []
    todo = None
    for rnd in range(rounds + 1):
        res = check(job, todo, log_tag=f"qa_keyframes_r{rnd}")
        history.append({"round": rnd, "results": res})
        major = [r for r in res if r["severity"] == "major"]
        if not major or rnd == rounds:
            break
        sb = job.storyboard
        fixed = []
        for r in major:
            i = r["index"]
            seg = sb["segments"][i]
            if seg.get("visual_tool") == "machine" and r["fix"] != "fallback":
                continue  # machine 重建要十几分钟：只记录问题，不自动重做
            if r["fix"] == "respec" and r.get("visual_spec_json"):
                try:
                    seg["visual_spec"] = json.loads(r["visual_spec_json"])
                    fixed.append(i)
                    continue
                except json.JSONDecodeError:
                    pass
            if seg.get("visual_tool") != "motion":  # 换成更稳的工具
                chain = FALLBACKS.get(seg.get("visual_tool"), ["motion"]) or ["motion"]
                seg.setdefault("qa_from", seg.get("visual_tool"))
                seg["visual_tool"] = "motion" if "motion" in chain else chain[-1]
                spec = seg.get("visual_spec") or {}
                fb = spec.get("fallback") or {}
                seg["visual_spec"] = {"layout": fb.get("layout") or "card",
                                      "heading": fb.get("heading") or seg.get("on_screen_text") or seg["narration"][:16],
                                      "kicker": spec.get("kicker", ""), "highlight": spec.get("highlight", [])}
                fixed.append(i)
        if not fixed:
            break
        job.save_storyboard(sb)
        for i in fixed:
            job.render_segment(i, force=True)
        todo = fixed
    final = {}
    for h in history:  # 每镜取最后一次结果
        for r in h["results"]:
            final[r["index"]] = r
    out = {"rounds": history, "final": [final[k] for k in sorted(final)],
           "major_left": sum(1 for r in final.values() if r["severity"] == "major"),
           "explain_avg": round(sum(r.get("explain", 3) for r in final.values()) / max(1, len(final)), 2),
           "explain_low": sorted(k for k, r in final.items() if r.get("explain", 3) <= 2),
           "fixed": sorted({r["index"] for h in history[:-1] for r in h["results"] if r["severity"] == "major"})}
    (job.dir / "qa").mkdir(exist_ok=True)
    (job.dir / "qa" / "keyframes.json").write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")
    return out
