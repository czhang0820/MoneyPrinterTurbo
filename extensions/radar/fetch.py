"""抓取热点：RSSHub（多实例故障转移）/ RSS / Google 新闻 / Google 趋势 / 内置直连抓取器 → 过滤 → 去重 → 入库。"""
from __future__ import annotations

import difflib
import hashlib
import html
import re
from pathlib import Path
from urllib.parse import quote_plus

import feedparser
import requests
import yaml
from loguru import logger

from extensions import settings
from extensions.radar import store

FEEDS_FILE = settings.EXT_DIR / "radar" / "feeds.yaml"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"


def load_config() -> dict:
    cfg = yaml.safe_load(FEEDS_FILE.read_text(encoding="utf-8"))
    env_bases = [b.strip().rstrip("/") for b in settings.env("RSSHUB_BASE").split(",") if b.strip()]
    if env_bases:
        cfg["rsshub_instances"] = env_bases + [b for b in cfg.get("rsshub_instances", []) if b not in env_bases]
    return cfg


def norm_title(t: str) -> str:
    return re.sub(r"[\s\W_]+", "", html.unescape(t or "")).lower()


def _clean(s: str) -> str:
    s = re.sub(r"<[^>]+>", " ", html.unescape(s or ""))
    return re.sub(r"\s+", " ", s).strip()


def _parse_feed(text: str, limit: int) -> list[dict]:
    fp = feedparser.parse(text)
    out = []
    for i, e in enumerate(fp.entries[:limit]):
        out.append({"title": _clean(e.get("title", "")), "link": e.get("link", ""),
                    "summary": _clean(e.get("summary", ""))[:400], "published": e.get("published", ""),
                    "rank": i + 1})
    return [x for x in out if x["title"]]


# ---------- Google 新闻 / Google 趋势 ----------
GNEWS_ED = {"zh": "hl=zh-CN&gl=CN&ceid=CN:zh-Hans", "en": "hl=en-US&gl=US&ceid=US:en"}


def gnews_url(feed: dict) -> str:
    """type: google_news —— q（关键词，可选）/ topic（WORLD NATION BUSINESS TECHNOLOGY SCIENCE HEALTH ...，可选）/
    lang（zh | en）/ when（只要最近多久，如 1d，仅关键词搜索有效）。都不填 = 头条。"""
    ed = GNEWS_ED.get(feed.get("lang", "zh"), GNEWS_ED["zh"])
    if feed.get("q"):
        q = feed["q"] + (f" when:{feed['when']}" if feed.get("when") else "")
        return f"https://news.google.com/rss/search?q={quote_plus(q)}&{ed}"
    if feed.get("topic"):
        return f"https://news.google.com/rss/headlines/section/topic/{feed['topic'].upper()}?{ed}"
    return f"https://news.google.com/rss?{ed}"


def _parse_gnews(text: str, limit: int) -> list[dict]:
    """去掉标题末尾的“ - 媒体名”（否则同一事件跨媒体对不上），媒体名写进摘要。"""
    out = []
    for i, e in enumerate(feedparser.parse(text).entries[:limit]):
        title, src = _clean(e.get("title", "")), _clean((e.get("source") or {}).get("title", ""))
        if src and title.endswith(" - " + src):
            title = title[: -len(src) - 3].rstrip()
        else:
            title = re.sub(r"\s+-\s+[^-]{2,40}$", "", title)
        if title:
            out.append({"title": title, "link": e.get("link", ""), "summary": f"来源：{src}" if src else "",
                        "published": e.get("published", ""), "rank": i + 1})
    return out


def _parse_trends(text: str, limit: int) -> list[dict]:
    """Google 趋势只给热词：用第一条相关新闻的标题/链接补充（链接是原文，可直接读取）。"""
    out = []
    for i, e in enumerate(feedparser.parse(text).entries[:limit]):
        word = _clean(e.get("title", ""))
        news, src, url = _clean(e.get("ht_news_item_title", "")), _clean(e.get("ht_news_item_source", "")), e.get("ht_news_item_url", "")
        traffic = e.get("ht_approx_traffic", "")
        if word:
            out.append({"title": word, "link": url,
                        "summary": "；".join(x for x in [f"搜索量 {traffic}" if traffic else "",
                                                          f"相关新闻：{news}（{src}）" if news else ""] if x),
                        "published": e.get("published", ""), "rank": i + 1})
    return out


def _get(url: str, timeout: int = 25) -> requests.Response:
    r = requests.get(url, headers={"User-Agent": UA}, timeout=timeout)
    r.raise_for_status()
    if "Just a moment" in r.text[:500]:
        raise RuntimeError("Cloudflare 验证页")
    return r


# ---------- 内置直连抓取器 ----------
def builtin_baidu(limit: int) -> list[dict]:
    j = _get("https://top.baidu.com/api/board?platform=wise&tab=realtime").json()
    rows = []
    for card in j["data"]["cards"]:
        for blk in card.get("content", []):
            for it in (blk.get("content") if isinstance(blk.get("content"), list) else [blk]):
                if it.get("word"):
                    rows.append({"title": it["word"], "link": it.get("url", ""), "summary": it.get("desc", ""),
                                 "published": "", "rank": len(rows) + 1})
    return rows[:limit]


def builtin_zhihu(limit: int) -> list[dict]:
    j = _get(f"https://api.zhihu.com/topstory/hot-lists/total?limit={limit}").json()
    rows = []
    for i, d in enumerate(j.get("data", [])):
        t = d.get("target", {})
        title = t.get("title") or (t.get("title_area") or {}).get("text", "")
        link = (t.get("url") or "").replace("api.zhihu.com/questions", "www.zhihu.com/question")
        rows.append({"title": title, "link": link, "summary": _clean(t.get("excerpt", ""))[:400],
                     "published": "", "rank": i + 1})
    return [r for r in rows if r["title"]][:limit]


BUILTIN = {"baidu": builtin_baidu, "zhihu": builtin_zhihu}


def fetch_feed(feed: dict, cfg: dict) -> tuple[list[dict], str]:
    """返回 (条目, 实际来源)；全部失败抛异常。"""
    limit = cfg.get("settings", {}).get("max_items_per_feed", 30)
    errors = []
    if feed["type"] == "rsshub":
        for base in cfg.get("rsshub_instances", []):
            try:
                items = _parse_feed(_get(base.rstrip("/") + feed["route"]).text, limit)
                if items:
                    return items, base
                errors.append(f"{base}: 空")
            except Exception as e:
                errors.append(f"{base}: {str(e)[:80]}")
    elif feed["type"] == "rss":
        try:
            items = _parse_feed(_get(feed["url"]).text, limit)
            if items:
                return items, feed["url"]
        except Exception as e:
            errors.append(str(e)[:120])
    elif feed["type"] in ("google_news", "google_trends"):
        url = (gnews_url(feed) if feed["type"] == "google_news"
               else f"https://trends.google.com/trending/rss?geo={feed.get('geo', 'US')}")
        try:
            parse = _parse_gnews if feed["type"] == "google_news" else _parse_trends
            items = parse(_get(url).text, limit)
            if items:
                return items, url
            errors.append("空")
        except Exception as e:
            errors.append(str(e)[:120])
    elif feed["type"] == "builtin":
        return BUILTIN[feed["builtin"]](limit), f"builtin:{feed['builtin']}"
    fb = feed.get("fallback")
    if fb in BUILTIN:
        try:
            return BUILTIN[fb](limit), f"builtin:{fb}"
        except Exception as e:
            errors.append(f"builtin:{fb}: {e}")
    raise RuntimeError("；".join(errors) or "无结果")


def _passes(title: str, s: dict) -> bool:
    inc, exc = s.get("include_keywords") or [], s.get("exclude_keywords") or []
    low = title.lower()  # 英文关键词不区分大小写
    if inc and not any(k.lower() in low for k in inc):
        return False
    return not any(k.lower() in low for k in exc)


def run_fetch(only: list[str] | None = None) -> dict:
    cfg = load_config()
    s = cfg.get("settings", {})
    thr = float(s.get("similar_threshold", 0.8))
    known = store.recent_titles(3)
    known_norm = [(i, norm_title(t)) for i, t in known]
    summary = {"feeds": {}, "new": 0, "merged": 0, "filtered": 0}
    for feed in cfg.get("feeds", []):
        if not feed.get("enabled", True) or (only and feed["id"] not in only):
            continue
        try:
            items, via = fetch_feed(feed, cfg)
            store.log_run(feed["id"], True, len(items), via)
        except Exception as e:
            logger.warning(f"[radar] {feed['id']} 失败：{e}")
            store.log_run(feed["id"], False, 0, "", str(e))
            summary["feeds"][feed["id"]] = {"ok": False, "error": str(e)[:200]}
            continue
        n_new = 0
        for it in items:
            if not _passes(it["title"], s):
                summary["filtered"] += 1
                continue
            nt = norm_title(it["title"])
            iid = hashlib.md5(nt.encode()).hexdigest()[:16]
            rank = it.get("rank", 30)
            score = round(float(feed.get("weight", 1.0)) * (1.0 - min(rank, 50) / 60), 3)
            merge = None
            for kid, kt in known_norm:
                if kid == iid or (len(nt) >= 4 and difflib.SequenceMatcher(None, nt, kt).ratio() >= thr):
                    merge = kid
                    break
            tid = store.upsert({**it, "id": iid, "feed": feed["id"], "score": score}, merge_into=merge)
            if merge:
                summary["merged"] += 1
            else:
                n_new += 1
                known_norm.append((tid, nt))
        summary["new"] += n_new
        summary["feeds"][feed["id"]] = {"ok": True, "count": len(items), "new": n_new, "via": via}
    summary["cleaned"] = store.cleanup(int(s.get("keep_days", 7)))
    return summary
