"""批量任务：一个 YAML（或一行一个主题）→ 逐条建任务 → 出片 + 自检 → 汇总。

tasks.yaml：
  defaults: {playbook: auto, style: auto, lang: auto, quality: standard, qa: true, landscape: false, bgm: random, cast: "", publish: true,
             duration: auto,                 # 视频时长（秒）；auto = AI 按内容判断
             output: video, carousel_kind: article, carousel_size: "3:4", carousel_video: false}
  # output: video | carousel（图文）| both；carousel_kind: article（长文）| gallery（图集）；carousel_video: 图文再转成视频
  tasks:
    - 为什么飞机能飞起来？                    # 一句话
    - {topic: 高压锅为什么快, playbook: principle, style: tech_launch}
    - {url: https://..., playbook: news_flash}
    - {file: D:/docs/notes.md}

python -m extensions.batch run tasks.yaml [--workers 1]
python -m extensions.batch status [批次id]
"""
from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import yaml
from loguru import logger

from extensions import settings
from extensions.job import Job, _rj, _wj

BATCH_DIR = settings.STORAGE / "_batch"
_LOCK = threading.RLock()


def parse(text_or_yaml: str) -> dict:
    """YAML 或纯文本（一行一个主题）→ {defaults, tasks}。"""
    try:
        data = yaml.safe_load(text_or_yaml)
    except yaml.YAMLError:
        data = None
    if isinstance(data, dict) and "tasks" in data:
        defaults, tasks = data.get("defaults") or {}, data["tasks"] or []
    elif isinstance(data, list):
        defaults, tasks = {}, data
    else:
        defaults, tasks = {}, [ln.strip() for ln in text_or_yaml.splitlines() if ln.strip() and not ln.startswith("#")]
    norm = []
    for t in tasks:
        t = {"topic": t} if isinstance(t, str) else dict(t)
        norm.append({**defaults, **t})
    return {"defaults": defaults, "tasks": norm}


def _input(t: dict) -> dict:
    if t.get("url"):
        return {"kind": "url", "url": t["url"]}
    if t.get("file"):
        p = Path(t["file"])
        return {"kind": "video" if p.suffix.lower() in (".mp4", ".mov", ".mkv", ".webm", ".m4a", ".mp3") else "file",
                "path": str(p)}
    return {"kind": "text", "text": str(t.get("text") or t.get("topic", ""))}


def _steps(t: dict) -> list[str]:
    out = t.get("output") or "video"
    s = ["ingest", "classify"]
    if out in ("carousel", "both"):
        s += ["carousel_write", "carousel"] + (["carousel_video"] if t.get("carousel_video") else [])             + (["carousel_publish"] if t.get("publish", True) else [])
    if out == "carousel":
        return s
    s += ["storyboard", "audio", "visuals"]
    if t.get("qa", True):
        s.append("qa_keyframes")
    s.append("compose")
    if t.get("qa", True):
        s.append("qa_final")
    if t.get("publish", True):
        s.append("publish")
    return s


def _save(b: dict) -> None:
    with _LOCK:
        b["updated"] = datetime.now().isoformat(timespec="seconds")
        _wj(BATCH_DIR / f"{b['id']}.json", b)


def create(spec: dict, name: str = "") -> dict:
    BATCH_DIR.mkdir(parents=True, exist_ok=True)
    bid = datetime.now().strftime("B%Y%m%d-%H%M%S")
    b = {"id": bid, "name": name or bid, "created": datetime.now().isoformat(timespec="seconds"), "status": "pending",
         "items": [{"n": i + 1, "task": t, "task_id": None, "status": "pending", "error": ""}
                   for i, t in enumerate(spec["tasks"])]}
    _save(b)
    return b


def _run_item(b: dict, it: dict) -> None:
    t = it["task"]
    try:
        job = Job(it["task_id"]) if it.get("task_id") else Job.create(_input(t))
        it["task_id"], it["status"], it["started"] = job.id, "running", time.time()
        _save(b)
        upd = {"source": "batch", "batch": b["id"], "stage": "create"}
        if t.get("pool_id"):
            upd["pool_id"] = t["pool_id"]
            from extensions.studio import pool
            pool.update(t["pool_id"], status="used", task_id=job.id)
        if t.get("playbook") and t["playbook"] != "auto":
            upd["genre"] = t["playbook"]
        if t.get("style") and t["style"] != "auto":
            upd["style"] = t["style"]
        if t.get("lang") and t["lang"] != "auto":
            upd["lang"] = t["lang"]
        if t.get("landscape"):
            upd["size"] = [1920, 1080]
        if t.get("cast"):
            upd["cast"] = t["cast"]
        if t.get("duration") and str(t["duration"]) != "auto":
            upd["duration_target"] = int(t["duration"])
        if t.get("bgm") and t["bgm"] != "random":
            upd["bgm"] = t["bgm"]
        out = t.get("output") or "video"
        upd["output"] = out
        if out != "video":
            kind = t.get("carousel_kind") or "article"
            upd.update(carousel_kind=kind, carousel_size="3:4" if kind == "article" else (t.get("carousel_size") or "9:16"))
        job.update(**upd)
        job.run_steps(_steps(t), quality=t.get("quality", "standard"), stage_after="publish",
                      stage_on={"audio": "produce", "carousel": "produce"})
        st = job.state
        if st.get("status") == "error":
            raise RuntimeError(st.get("error"))
        rep = _rj(job.dir / "report.json", {})
        it.update(status="done", final=st.get("final") or (st.get("carousel") or {}).get("zip"), title=st.get("title"),
                  pages=(st.get("carousel") or {}).get("pages"),
                  duration=rep.get("duration"), qa=rep.get("qa"), elapsed=round(time.time() - it["started"]))
    except Exception as e:
        logger.error(f"[batch {b['id']}] 第 {it['n']} 条失败：{e}")
        it.update(status="error", error=str(e)[:400])
    _save(b)


def run(bid: str, workers: int = 1, retry_failed: bool = True) -> dict:
    b = load(bid)
    b["status"] = "running"
    _save(b)
    todo = [it for it in b["items"] if it["status"] != "done" and (retry_failed or it["status"] != "error")]
    with ThreadPoolExecutor(max_workers=max(1, workers)) as ex:
        list(ex.map(lambda it: _run_item(b, it), todo))
    b["status"] = "done" if all(it["status"] == "done" for it in b["items"]) else "partial"
    _save(b)
    return b


_THREADS: dict[str, threading.Thread] = {}


def start(bid: str, workers: int = 1) -> threading.Thread:
    if is_running(bid):
        raise RuntimeError("该批次正在运行")
    th = threading.Thread(target=run, args=(bid, workers), daemon=True)
    _THREADS[bid] = th
    th.start()
    return th


def is_running(bid: str) -> bool:
    th = _THREADS.get(bid)
    return bool(th and th.is_alive())


def load(bid: str) -> dict:
    return _rj(BATCH_DIR / f"{bid}.json")


def list_batches(limit: int = 30) -> list[dict]:
    if not BATCH_DIR.exists():
        return []
    return [_rj(p) for p in sorted(BATCH_DIR.glob("B*.json"), reverse=True)[:limit]]


def summary(b: dict) -> dict:
    c = {}
    for it in b["items"]:
        c[it["status"]] = c.get(it["status"], 0) + 1
    return c


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    settings.ffmpeg_dir()
    ap = argparse.ArgumentParser(prog="batch")
    sub = ap.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("run")
    p.add_argument("file")
    p.add_argument("--workers", type=int, default=1)
    p.add_argument("--name", default="")
    p = sub.add_parser("resume")
    p.add_argument("batch_id")
    p.add_argument("--workers", type=int, default=1)
    p = sub.add_parser("status")
    p.add_argument("batch_id", nargs="?")
    a = ap.parse_args(argv)
    if a.cmd == "run":
        spec = parse(Path(a.file).read_text(encoding="utf-8"))
        b = create(spec, a.name or Path(a.file).stem)
        print(f"批次 {b['id']}：{len(b['items'])} 条")
        b = run(b["id"], a.workers)
    elif a.cmd == "resume":
        b = run(a.batch_id, a.workers)
    else:
        bs = [load(a.batch_id)] if a.batch_id else list_batches(10)
        for b in bs:
            print(b["id"], b["name"], b["status"], summary(b))
        return
    for it in b["items"]:
        print(f"{it['n']:>2} {it['status']:6} {it.get('task_id') or '':24} {it.get('title') or it['task'].get('topic', '')}"
              f" {it.get('qa') or ''} {it.get('error') or ''}")


if __name__ == "__main__":
    main()
