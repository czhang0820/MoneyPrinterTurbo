"""选题池（SQLite：storage/ext/_pool/pool.db）：收藏的热点、手动选题、链接、上传的视频/文档、对标账号。"""
from __future__ import annotations

import hashlib
import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from extensions import settings

DB = settings.STORAGE / "_pool" / "pool.db"
SCHEMA = """
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  kind TEXT DEFAULT 'text',      -- text / url / video / file
  text TEXT, url TEXT, path TEXT,
  source TEXT DEFAULT 'manual',  -- manual / radar / benchmark / upload
  source_ref TEXT,               -- 雷达条目 id / 对标账号 id
  note TEXT, tags TEXT,
  status TEXT DEFAULT 'pool',    -- pool / used / archived
  task_id TEXT,
  created REAL, updated REAL
);
CREATE INDEX IF NOT EXISTS idx_topic_status ON topics(status);
CREATE TABLE IF NOT EXISTS benchmarks (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL, platform TEXT, url TEXT, note TEXT, created REAL
);
"""
SOURCES = {"manual": "手动", "radar": "热点", "benchmark": "对标", "upload": "上传"}
KINDS = {"text": "一句话", "url": "链接", "video": "视频", "file": "文档"}
VIDEO_EXT = (".mp4", ".mov", ".mkv", ".webm", ".mp3", ".wav", ".m4a")


@contextmanager
def conn():
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB, timeout=30)
    c.row_factory = sqlite3.Row
    c.executescript(SCHEMA)
    try:
        yield c
        c.commit()
    finally:
        c.close()


def _id(*parts) -> str:
    return hashlib.md5(("|".join(map(str, parts)) + str(time.time())).encode()).hexdigest()[:10]


def guess(text: str) -> dict:
    """一行输入 → {kind, title, text/url}。"""
    t = text.strip()
    if t.startswith(("http://", "https://")) and " " not in t:
        return {"kind": "url", "url": t, "title": t}
    # 抖音等分享口令：取出其中的链接，前面的文字作标题
    import re
    m = re.search(r"https?://\S+", t)
    if m and len(t) - len(m.group(0)) < 200 and ("douyin" in t or "xhslink" in t or "b23.tv" in t):
        title = re.sub(r"https?://\S+", "", t).strip()[:80] or m.group(0)
        return {"kind": "url", "url": m.group(0), "title": title}
    return {"kind": "text", "text": t, "title": t[:80]}


def add(title: str, kind: str = "text", text: str = "", url: str = "", path: str = "", source: str = "manual",
        source_ref: str = "", note: str = "", tags: str = "") -> str:
    tid = _id(title, url, path)
    now = time.time()
    with conn() as c:
        if source_ref:  # 同一条热点 / 对标作品不重复收藏
            r = c.execute("SELECT id FROM topics WHERE source=? AND source_ref=? AND status!='archived'",
                          (source, source_ref)).fetchone()
            if r:
                return r["id"]
        c.execute("INSERT INTO topics(id,title,kind,text,url,path,source,source_ref,note,tags,status,created,updated) "
                  "VALUES(?,?,?,?,?,?,?,?,?,?,'pool',?,?)",
                  (tid, title.strip()[:300], kind, text, url, path, source, source_ref, note, tags, now, now))
    return tid


def add_radar(item: dict) -> str:
    return add(item["title"], kind="text", text=item["title"] + ("\n" + item["summary"] if item.get("summary") else ""),
               url=item.get("link") or "", source="radar", source_ref=item["id"])


def items(status: str | None = "pool", limit: int = 500) -> list[dict]:
    q, args = "SELECT * FROM topics", ()
    if status:
        q += " WHERE status=?"
        args = (status,)
    with conn() as c:
        return [dict(r) for r in c.execute(q + " ORDER BY created DESC LIMIT ?", (*args, limit))]


def get(tid: str) -> dict | None:
    with conn() as c:
        r = c.execute("SELECT * FROM topics WHERE id=?", (tid,)).fetchone()
    return dict(r) if r else None


def update(tid: str, **kw) -> None:
    if not kw:
        return
    kw["updated"] = time.time()
    cols = ",".join(f"{k}=?" for k in kw)
    with conn() as c:
        c.execute(f"UPDATE topics SET {cols} WHERE id=?", (*kw.values(), tid))


def count(status: str = "pool") -> int:
    with conn() as c:
        return c.execute("SELECT COUNT(*) FROM topics WHERE status=?", (status,)).fetchone()[0]


def job_input(t: dict) -> dict:
    """选题 → Job 输入。"""
    if t["kind"] in ("video", "file") and t.get("path"):
        return {"kind": t["kind"], "path": t["path"]}
    if t["kind"] == "url" and t.get("url"):
        return {"kind": "url", "url": t["url"]}
    txt = t.get("text") or t["title"]
    if t.get("note"):
        txt += f"\n（创作备注：{t['note']}）"
    return {"kind": "text", "text": txt}


def batch_task(t: dict) -> dict:
    """选题 → batch.py 的任务字典。"""
    inp = job_input(t)
    d = {"pool_id": t["id"]}
    if inp["kind"] == "url":
        d["url"] = inp["url"]
    elif inp.get("path"):
        d["file"] = inp["path"]
    else:
        d["text"] = inp["text"]
        d["topic"] = t["title"]
    return d


def to_job(tid: str, output: str = "video", carousel_kind: str = "article", carousel_size: str = "3:4",
           landscape: bool = False, auto: bool = False):
    """从选题开一个创作任务：读取 + 自动识别（auto=True 则一路做到待发布）。"""
    from extensions.job import Job
    from extensions.studio import stages
    t = get(tid)
    if not t:
        raise KeyError(tid)
    job = Job.create(job_input(t))
    job.update(size=[1920, 1080] if landscape else [1080, 1920], output=output, carousel_kind=carousel_kind,
               carousel_size="3:4" if carousel_kind == "article" else carousel_size, stage="create",
               pool_id=tid, source=t["source"] if t["source"] != "manual" else "pool", title=t["title"][:60])
    if t["source"] == "radar" and t.get("source_ref"):
        job.update(radar_item=t["source_ref"])
        try:
            from extensions.radar import store
            store.set_status(t["source_ref"], "used", task_id=job.id)
        except Exception:  # noqa: BLE001
            pass
    update(tid, status="used", task_id=job.id)
    if auto:
        stages.start_full_auto(job)
    else:
        job.start(["ingest", "classify"])
    return job


def save_upload(name: str, data: bytes) -> Path:
    d = settings.STORAGE / "_uploads"
    d.mkdir(parents=True, exist_ok=True)
    p = d / name
    p.write_bytes(data)
    return p


# ---------------- 对标账号 ----------------
def add_benchmark(name: str, platform: str = "douyin", url: str = "", note: str = "") -> str:
    bid = _id(name, url)
    with conn() as c:
        c.execute("INSERT INTO benchmarks(id,name,platform,url,note,created) VALUES(?,?,?,?,?,?)",
                  (bid, name.strip(), platform, url.strip(), note, time.time()))
    return bid


def benchmarks() -> list[dict]:
    with conn() as c:
        return [dict(r) for r in c.execute("SELECT * FROM benchmarks ORDER BY created DESC")]


def delete_benchmark(bid: str) -> None:
    with conn() as c:
        c.execute("DELETE FROM benchmarks WHERE id=?", (bid,))
