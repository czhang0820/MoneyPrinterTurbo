"""热点存储（SQLite：storage/ext/_radar/radar.db）。"""
from __future__ import annotations

import sqlite3
import time
from contextlib import contextmanager
from pathlib import Path

from extensions import settings

DB = settings.STORAGE / "_radar" / "radar.db"
SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,           -- 归一化标题的 md5
  title TEXT NOT NULL,
  link TEXT,
  summary TEXT,
  feeds TEXT,                    -- 出现过的源 id，逗号分隔
  best_rank INTEGER,
  published TEXT,
  first_seen REAL,
  last_seen REAL,
  hits INTEGER DEFAULT 1,        -- 被抓到的次数（跨源/跨轮）
  score REAL DEFAULT 0,
  status TEXT DEFAULT 'new',     -- new / drafting / review / approved / produced / ignored / failed
  task_id TEXT,
  note TEXT
);
CREATE INDEX IF NOT EXISTS idx_status ON items(status);
CREATE TABLE IF NOT EXISTS runs (
  at REAL, feed TEXT, ok INTEGER, count INTEGER, via TEXT, error TEXT
);
"""


@contextmanager
def conn():
    DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB, timeout=30)
    c.row_factory = sqlite3.Row
    try:
        c.executescript(SCHEMA)
        yield c
        c.commit()
    finally:
        c.close()


def recent_titles(days: int = 3) -> list[tuple[str, str]]:
    with conn() as c:
        rows = c.execute("SELECT id, title FROM items WHERE last_seen > ?", (time.time() - days * 86400,)).fetchall()
    return [(r["id"], r["title"]) for r in rows]


def upsert(item: dict, merge_into: str | None = None) -> str:
    now = time.time()
    with conn() as c:
        target = merge_into or item["id"]
        row = c.execute("SELECT * FROM items WHERE id=?", (target,)).fetchone()
        if row:
            feeds = set(filter(None, (row["feeds"] or "").split(","))) | {item["feed"]}
            c.execute("""UPDATE items SET last_seen=?, hits=hits+1, feeds=?, best_rank=MIN(best_rank, ?),
                         link=COALESCE(NULLIF(link,''), ?), summary=COALESCE(NULLIF(summary,''), ?), score=?
                         WHERE id=?""",
                      (now, ",".join(sorted(feeds)), item.get("rank", 99), item.get("link", ""),
                       item.get("summary", ""), max(row["score"], item["score"]) + 0.25 * (len(feeds) > len(
                           set(filter(None, (row["feeds"] or "").split(","))))), target))
        else:
            c.execute("""INSERT INTO items(id,title,link,summary,feeds,best_rank,published,first_seen,last_seen,score)
                         VALUES(?,?,?,?,?,?,?,?,?,?)""",
                      (item["id"], item["title"], item.get("link", ""), item.get("summary", ""), item["feed"],
                       item.get("rank", 99), item.get("published", ""), now, now, item["score"]))
        return target


def list_items(status: str | None = None, limit: int = 200, order: str = "score DESC") -> list[dict]:
    q = "SELECT * FROM items"
    args: tuple = ()
    if status:
        q += " WHERE status=?"
        args = (status,)
    q += f" ORDER BY {order} LIMIT ?"
    with conn() as c:
        return [dict(r) for r in c.execute(q, args + (limit,)).fetchall()]


def get(item_id: str) -> dict | None:
    with conn() as c:
        r = c.execute("SELECT * FROM items WHERE id=?", (item_id,)).fetchone()
    return dict(r) if r else None


def set_status(item_id: str, status: str, task_id: str | None = None, note: str | None = None) -> None:
    with conn() as c:
        c.execute("UPDATE items SET status=?, task_id=COALESCE(?, task_id), note=COALESCE(?, note) WHERE id=?",
                  (status, task_id, note, item_id))


def log_run(feed: str, ok: bool, count: int, via: str, error: str = "") -> None:
    with conn() as c:
        c.execute("INSERT INTO runs VALUES(?,?,?,?,?,?)", (time.time(), feed, int(ok), count, via, error[:500]))


def last_runs(limit: int = 30) -> list[dict]:
    with conn() as c:
        return [dict(r) for r in c.execute("SELECT * FROM runs ORDER BY at DESC LIMIT ?", (limit,)).fetchall()]


def cleanup(keep_days: int) -> int:
    with conn() as c:
        cur = c.execute("DELETE FROM items WHERE last_seen < ? AND status IN ('new','ignored')",
                        (time.time() - keep_days * 86400,))
        return cur.rowcount
