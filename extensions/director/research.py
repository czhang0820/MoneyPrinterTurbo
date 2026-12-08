"""联网查证：新闻 / 专业类先查证，整理事实清单和来源；查不到的内容不写。

输出存为 storage/ext/<任务id>/research.json，分镜只允许使用其中的 facts。
"""
from __future__ import annotations

import json
from datetime import date
from pathlib import Path
from urllib.parse import urlparse

from loguru import logger

from extensions import settings
from extensions.llm import codex

LANG_NAME = {"zh": "简体中文", "en": "English"}


def _fill(tpl: str, **kw) -> str:
    for k, v in kw.items():
        tpl = tpl.replace("{" + k + "}", str(v))
    return tpl


def _valid_url(u: str) -> bool:
    p = urlparse(u or "")
    return p.scheme in ("http", "https") and bool(p.netloc) and len(p.path.strip("/")) > 0


def research(topic: str, material: str = "", lang: str = "zh", log_dir: Path | None = None) -> dict:
    prompt = _fill((settings.PROMPT_DIR / "research.md").read_text(encoding="utf-8"),
                   today=date.today().isoformat(), topic=topic, material=(material or "（无）")[:5000],
                   lang_name=LANG_NAME.get(lang, lang))
    schema = json.loads((settings.SCHEMA_DIR / "research.schema.json").read_text(encoding="utf-8"))
    res = codex.run_json(prompt, schema, web_search=True, effort="medium", timeout=900,
                         log_dir=log_dir, tag="research")
    # 清洗：去掉无效来源，重映射 source_ids；没有有效来源的事实丢弃
    keep, remap = [], {}
    for i, s in enumerate(res["sources"]):
        if _valid_url(s["url"]):
            remap[i] = len(keep)
            keep.append(s)
    facts = []
    for f in res["facts"]:
        ids = [remap[i] for i in f["source_ids"] if i in remap]
        if ids:
            facts.append({**f, "source_ids": ids})
        else:
            res["unknowns"].append(f"（无有效出处，已剔除）{f['claim']}")
    dropped = len(res["facts"]) - len(facts)
    if dropped:
        logger.info(f"[research] 剔除 {dropped} 条无有效来源的事实")
    res.update(sources=keep, facts=facts,
               screenshot_urls=[u for u in res["screenshot_urls"] if u in {s["url"] for s in keep}][:3])
    res["checked_at"] = date.today().isoformat()
    return res


def for_prompt(res: dict) -> dict:
    """喂给编剧的精简版事实清单。"""
    return {
        "facts": [{"claim": f["claim"], "confidence": f["confidence"],
                   "sources": [res["sources"][i]["publisher"] for i in f["source_ids"]]} for f in res["facts"]],
        "sources": [{"title": s["title"], "url": s["url"], "published": s["published"],
                     "publisher": s["publisher"]} for s in res["sources"]],
        "screenshot_urls": res.get("screenshot_urls", []),
        "timeline": res.get("timeline", []),
        "unknowns_do_not_use": res.get("unknowns", []),
    }


def source_items(res: dict, limit: int = 4) -> list[str]:
    out = []
    for s in res.get("sources", [])[:limit]:
        pub = (s.get("published") or "")[:10]
        out.append(f"{s.get('publisher') or urlparse(s['url']).netloc} · {pub}" if pub else
                   (s.get("publisher") or urlparse(s["url"]).netloc))
    return out


def ensure_source_card(sb: dict, res: dict, lang: str = "zh") -> dict:
    """用查证结果覆盖分镜的 sources，并保证结尾有来源卡。"""
    sb["sources"] = [{"title": s["title"], "url": s["url"], "published": s["published"]} for s in res["sources"]]
    if not res.get("sources"):
        return sb
    spec = {"layout": "sources", "kicker": "信息来源" if lang == "zh" else "Sources",
            "heading": "以上信息来自" if lang == "zh" else "Reported by",
            "items": source_items(res)}
    for seg in sb["segments"]:
        if seg.get("role") == "source":
            seg["visual_tool"] = "motion"
            seg["visual_spec"] = spec
            seg["on_screen_text"] = spec["heading"]
            return sb
    sb["segments"].append({
        "id": f"s{len(sb['segments']) + 1:02d}", "role": "source",
        "narration": "以上信息综合自公开报道，来源见屏幕。" if lang == "zh" else "Sources are on screen.",
        "visual_tool": "motion", "visual_spec": spec, "on_screen_text": spec["heading"], "duration_hint": 3,
    })
    return sb
