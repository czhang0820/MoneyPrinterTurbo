"""案例库：用户标记“满意”的分镜存入 extensions/library/<genre>/，生成同类内容时挑 1–2 个作参考。"""
from __future__ import annotations

import json
import random
from datetime import datetime
from pathlib import Path

from extensions import settings


def save(task_id: str, storyboard: dict, note: str = "", rating: int = 5) -> Path:
    genre = storyboard.get("genre", "misc")
    d = settings.LIBRARY_DIR / genre
    d.mkdir(parents=True, exist_ok=True)
    item = {"task_id": task_id, "saved": datetime.now().isoformat(timespec="seconds"), "rating": rating,
            "note": note, "storyboard": storyboard}
    p = d / f"{task_id}.json"
    p.write_text(json.dumps(item, ensure_ascii=False, indent=2), encoding="utf-8")
    return p


def items(genre: str | None = None) -> list[dict]:
    base = settings.LIBRARY_DIR
    files = (base / genre).glob("*.json") if genre else base.glob("*/*.json")
    out = []
    for f in sorted(files, reverse=True):
        try:
            d = json.loads(f.read_text(encoding="utf-8"))
            d["_file"] = str(f)
            out.append(d)
        except Exception:
            continue
    return out


def remove(path: str) -> None:
    Path(path).unlink(missing_ok=True)


def pick_examples(genre: str, k: int = 2) -> list[dict]:
    """优先高评分、较新的案例；精简字段以控制提示词长度。"""
    its = items(genre)
    if not its:
        return []
    its.sort(key=lambda d: (d.get("rating", 0), d.get("saved", "")), reverse=True)
    top = its[: max(k * 2, k)]
    chosen = random.sample(top, min(k, len(top)))
    out = []
    for c in chosen:
        sb = c["storyboard"]
        out.append({"title": sb.get("title"), "hook": sb.get("hook"),
                    "segments": [{k2: s.get(k2) for k2 in ("role", "narration", "visual_tool", "on_screen_text")}
                                 for s in sb.get("segments", [])]})
    return out
