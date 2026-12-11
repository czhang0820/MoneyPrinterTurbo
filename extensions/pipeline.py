"""一键出片（CLI / 批量任务用）：ingest → classify → storyboard → audio → visuals → compose。

界面里的分步操作直接使用 extensions.job.Job。
"""
from __future__ import annotations

import json
import time
from pathlib import Path

from loguru import logger

from extensions.job import Job


def run(topic: str, playbook_id: str | None = None, style_id: str | None = None, lang: str | None = None,
        storyboard_file: str | None = None, task_id: str | None = None, size=(1080, 1920),
        quality: str = "standard", workers: int = 4, auto_classify: bool = True, qa: bool = True,
        cast: str | None = None, publish: bool = True, duration: int | None = None) -> dict:
    t0 = time.time()
    inp = {"kind": "text", "text": topic}
    job = Job(task_id) if task_id and (Job(task_id).dir / "job.json").exists() else Job.create(inp, task_id)
    sink = logger.add(str(job.logs / "pipeline.log"), encoding="utf-8", level="INFO")
    try:
        job.update(size=list(size), **({"genre": playbook_id} if playbook_id else {}),
                   **({"style": style_id} if style_id else {}), **({"lang": lang} if lang else {}),
                   **({"cast": cast} if cast else {}), **({"duration_target": int(duration)} if duration else {}))
        steps = {}
        if storyboard_file:
            sb = json.loads(Path(storyboard_file).read_text(encoding="utf-8"))
            if style_id:
                sb["style"] = style_id
            job.save_storyboard(sb)
            job.update(genre=job.state.get("genre") or sb["genre"], style=job.state.get("style") or sb["style"],
                       lang=job.state.get("lang") or sb.get("lang", "zh"))
        else:
            ts = time.time()
            job.run_ingest()
            if auto_classify and not (playbook_id and style_id):
                job.run_classify()
            else:
                job.update(topic=job.state["content"]["text"], lang=job.state.get("lang") or "zh")
            steps["classify"] = round(time.time() - ts, 1)
            ts = time.time()
            job.run_storyboard()
            steps["storyboard"] = round(time.time() - ts, 1)
        ts = time.time(); job.build_audio(); steps["tts"] = round(time.time() - ts, 1)
        ts = time.time(); job.render_all(workers=workers, quality=quality); steps["visuals"] = round(time.time() - ts, 1)
        if qa:
            from extensions.qa import keyframes
            ts = time.time(); keyframes.run(job); steps["qa_keyframes"] = round(time.time() - ts, 1)
        ts = time.time(); rep = job.compose(quality=quality); steps["compose"] = round(time.time() - ts, 1)
        rep.update(steps=steps, elapsed_s=round(time.time() - t0, 1), classify=job.state.get("classify"))
        (job.dir / "report.json").write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
        if qa:
            from extensions.qa import final as qa_final
            ts = time.time(); q = qa_final.run(job); steps["qa_final"] = round(time.time() - ts, 1)
            rep = json.loads((job.dir / "report.json").read_text(encoding="utf-8"))
            rep.update(steps=steps, elapsed_s=round(time.time() - t0, 1))
            (job.dir / "report.json").write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
        if publish:
            ts = time.time()
            job.run_steps(["publish"])
            steps["publish"] = round(time.time() - ts, 1)
            rep = json.loads((job.dir / "report.json").read_text(encoding="utf-8"))
            rep.update(steps=steps, elapsed_s=round(time.time() - t0, 1),
                       publish_dir=str(job.dir / "publish"), publish_error=job.state.get("publish_error", ""))
            (job.dir / "report.json").write_text(json.dumps(rep, ensure_ascii=False, indent=2), encoding="utf-8")
        logger.info(f"[pipeline] 完成 {rep['final']}（{rep['elapsed_s']}s）")
        return rep
    finally:
        logger.remove(sink)
