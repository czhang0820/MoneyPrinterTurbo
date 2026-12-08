"""把热点变成待审核草稿：建任务 → 读取 → 分类 → 联网查证 → 分镜，停在「待审核」，不出片。"""
from __future__ import annotations

import re

from loguru import logger

from extensions.job import Job
from extensions.radar import fetch, store

# 这些链接只是搜索/榜单页，正文没有价值，改用标题+摘要让查证智能体自己去找
# Google 新闻的链接是跳转页（要跑 JS 才到原文），同样只给标题+来源
_SEARCH_LINK = re.compile(r"s\.weibo\.com|weibo\.com/.*search|baidu\.com/s\?|zhihu\.com/search|search\.bilibili"
                          r"|news\.google\.com|trends\.google\.com", re.I)


def _input_for(item: dict) -> dict:
    link = item.get("link") or ""
    if link.startswith("http") and not _SEARCH_LINK.search(link):
        return {"kind": "url", "url": link, "radar_title": item["title"]}
    text = item["title"] + (f"\n{item['summary']}" if item.get("summary") else "")
    return {"kind": "text", "text": text}


def draft_item(item_id: str, genre: str | None = None) -> str:
    """同步生成草稿，返回任务 id。失败时热点标记为 failed 并抛出异常。"""
    item = store.get(item_id)
    if not item:
        raise KeyError(item_id)
    cfg = fetch.load_config().get("settings", {}).get("draft", {})
    genre = genre or cfg.get("genre", "news_flash")
    job = Job.create(_input_for(item))
    job.update(radar_item=item_id, radar_title=item["title"], review="pending", source="radar", stage="create")
    if genre and genre != "auto":
        job.update(genre=genre)
    lang = cfg.get("lang", "zh")
    if lang in ("zh", "en"):  # 英文新闻也默认做中文视频；auto 时由分类按原文判断
        job.update(lang=lang)
    store.set_status(item_id, "drafting", task_id=job.id)
    steps = ["ingest", "classify", "storyboard"]  # storyboard 内部按剧本自动联网查证
    job.run_steps(steps)
    st = job.state
    if st.get("status") == "error":
        store.set_status(item_id, "failed", note=st.get("error", "")[:300])
        raise RuntimeError(st.get("error"))
    job.update(status="review", step="待审核")
    store.set_status(item_id, "review")
    return job.id


def auto_draft(max_n: int | None = None) -> list[dict]:
    cfg = fetch.load_config().get("settings", {}).get("draft", {})
    n = int(max_n if max_n is not None else cfg.get("max_per_run", 3))
    min_score = float(cfg.get("min_score", 0.5))
    picked = [r for r in store.list_items("new", limit=200) if r["score"] >= min_score][:n]
    out = []
    for r in picked:
        try:
            tid = draft_item(r["id"])
            out.append({"item": r["title"], "task": tid, "ok": True})
        except Exception as e:
            logger.error(f"[radar] 草稿失败 {r['title']}: {e}")
            out.append({"item": r["title"], "ok": False, "error": str(e)[:200]})
    return out


def approve(task_id: str, quality: str = "standard", background: bool = True):
    """审核通过 → 配音、画面、合成。"""
    job = Job(task_id)
    job.update(review="approved", stage="produce")
    if job.state.get("radar_item"):
        store.set_status(job.state["radar_item"], "approved")
    steps = ["audio", "visuals", "qa_keyframes", "compose", "qa_final", "publish"]
    if background:
        return job.start(steps, quality=quality, stage_after="publish")
    job.run_steps(steps, quality=quality, stage_after="publish")
    sync_status(task_id)


def reject(task_id: str, note: str = "") -> None:
    job = Job(task_id)
    job.update(review="rejected", status="rejected", step="", stage="archived")
    if job.state.get("radar_item"):
        store.set_status(job.state["radar_item"], "ignored", note=note or "审核未通过")


def sync_status(task_id: str) -> None:
    st = Job(task_id).state
    rid = st.get("radar_item")
    if rid and st.get("review") == "approved" and st.get("status") == "done" and st.get("final"):
        store.set_status(rid, "produced")


def pending_reviews() -> list[dict]:
    return [j for j in Job.list(200) if j.get("source") == "radar" and j.get("review") == "pending"]
