"""热点雷达命令行（定时任务调用）。

python -m extensions.radar.cli fetch            # 只抓取
python -m extensions.radar.cli draft [-n 3]     # 对高分新热点生成待审核草稿
python -m extensions.radar.cli run   [-n 3]     # 抓取 + 草稿（定时任务用这个）
python -m extensions.radar.cli list  [--status new]
"""
from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime

from loguru import logger

from extensions import settings


def main(argv=None):
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    log_dir = settings.STORAGE / "_radar" / "logs"
    log_dir.mkdir(parents=True, exist_ok=True)
    logger.add(log_dir / f"radar-{datetime.now():%Y%m%d}.log", encoding="utf-8", rotation="5 MB", retention=10)

    ap = argparse.ArgumentParser(prog="radar")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("fetch")
    for name in ("draft", "run"):
        p = sub.add_parser(name)
        p.add_argument("-n", type=int, default=None, help="最多生成几条草稿（默认看 feeds.yaml）")
    p = sub.add_parser("list")
    p.add_argument("--status", default=None)
    p.add_argument("--limit", type=int, default=30)
    a = ap.parse_args(argv)

    from extensions.radar import draft, fetch, store
    settings.ffmpeg_dir()
    if a.cmd in ("fetch", "run"):
        res = fetch.run_fetch()
        logger.info(f"[radar] fetch: {json.dumps(res, ensure_ascii=False)}")
        print(json.dumps(res, ensure_ascii=False, indent=1))
    if a.cmd in ("draft", "run"):
        res = draft.auto_draft(a.n)
        logger.info(f"[radar] draft: {json.dumps(res, ensure_ascii=False)}")
        print(json.dumps(res, ensure_ascii=False, indent=1))
    if a.cmd == "list":
        for r in store.list_items(a.status, a.limit):
            print(f"{r['score']:.2f} {r['status']:9} {r['feeds']:20} {r['title']}")


if __name__ == "__main__":
    main()
