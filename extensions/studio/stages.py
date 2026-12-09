"""任务所处的流水线阶段（job.json 的 stage）和各阶段要跑的步骤。

create 创作（写分镜 / 图文稿，可改）→ produce 制作（配音、画面、出图、质检）
→ publish 待发布（文案、封面已备好）→ published 已发布；archived = 放弃 / 审核未通过。
"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path

from extensions.job import Job

STAGES = ["create", "produce", "publish", "published", "archived"]
NAMES = {"create": "创作中", "produce": "制作中", "publish": "待发布", "published": "已发布", "archived": "已归档"}
PLATFORMS = {"douyin": "抖音", "xiaohongshu": "小红书", "bilibili": "B站", "shipinhao": "视频号",
             "kuaishou": "快手", "youtube": "YouTube", "tiktok": "TikTok", "other": "其他"}


def _has_output(st: dict) -> bool:
    final = st.get("final")
    if final and Path(final).exists():
        return True
    return bool((st.get("carousel") or {}).get("files"))


def stage_of(st: dict) -> str:
    """显式 stage 优先；旧任务按产物推断。"""
    s = st.get("stage")
    if s in STAGES:
        return s
    if st.get("status") == "rejected":
        return "archived"
    if st.get("published"):
        return "published"
    if _has_output(st):
        return "publish"
    return "create"


def jobs(limit: int = 300) -> list[dict]:
    out = []
    for j in Job.list(limit):
        j = dict(j)
        j["_stage"] = stage_of(j)
        out.append(j)
    return out


def counts(js: list[dict] | None = None) -> dict:
    js = jobs() if js is None else js
    c = {s: 0 for s in STAGES}
    for j in js:
        c[j["_stage"]] += 1
    return c


def set_stage(job: Job, stage: str) -> None:
    assert stage in STAGES, stage
    job.update(stage=stage)


# ---------------- 各阶段步骤 ----------------
def write_steps(output: str) -> list[str]:
    return {"video": ["storyboard"], "carousel": ["carousel_write"], "kidsong": ["kid_audio", "kid_plan"],
            "both": ["storyboard", "carousel_write"]}.get(output or "video", ["storyboard"])


def produce_steps(st: dict) -> list[str]:
    out = st.get("output") or "video"
    if out == "kidsong":
        return ["kid_scenes", "kid_compose"]
    qa = st.get("qa", True)
    steps: list[str] = []
    if out in ("video", "both"):
        steps += ["audio", "visuals"] + (["qa_keyframes"] if qa else []) + ["compose"] \
            + (["qa_final"] if qa else []) + ["publish"]
    if out in ("carousel", "both"):
        steps += ["carousel"] + (["carousel_video"] if st.get("carousel_video") else []) + ["carousel_publish"]
    return steps


def start_produce(job: Job, quality: str | None = None) -> None:
    """定稿 → 进入制作并开始出片；完成后自动进入「待发布」。"""
    st = job.state
    if st.get("source") == "radar" and st.get("review") == "pending" and (st.get("output") or "video") == "video":
        from extensions.radar import draft
        draft.approve(job.id, quality=quality or st.get("quality") or "standard")
        return
    if st.get("source") == "radar" and st.get("review") == "pending":
        job.update(review="approved")
    q = quality or st.get("quality") or "standard"
    job.update(stage="produce", quality=q)
    job.start(produce_steps(job.state), quality=q, stage_after="publish")


def start_full_auto(job: Job, classify: bool = True) -> None:
    """一键全自动：读取 → 识别 → 写稿 → 制作 → 待发布。"""
    st = job.state
    if st.get("output") == "kidsong":
        steps = write_steps("kidsong") + produce_steps(st)
    else:
        steps = ["ingest"] + (["classify"] if classify else []) + write_steps(st.get("output")) + produce_steps(st)
    job.update(stage="create", auto=True)
    job.start(steps, quality=st.get("quality") or "standard", stage_after="publish",
              stage_on={"audio": "produce", "carousel": "produce", "kid_scenes": "produce"})


# ---------------- 发布记录与数据 ----------------
def mark_published(job: Job, platform: str, url: str = "", at: str | None = None) -> None:
    st = job.state
    pub = dict(st.get("published") or {})
    pub[platform] = {"url": url.strip(), "at": at or datetime.now().strftime("%Y-%m-%d %H:%M")}
    job.update(published=pub, stage="published")


def unmark_published(job: Job, platform: str) -> None:
    pub = dict(job.state.get("published") or {})
    pub.pop(platform, None)
    job.update(published=pub, stage="published" if pub else "publish")


METRIC_KEYS = {"views": "播放", "likes": "点赞", "comments": "评论", "shares": "转发", "favorites": "收藏",
               "followers": "涨粉"}


def add_metrics(job: Job, platform: str, values: dict, at: str | None = None) -> None:
    rows = list(job.state.get("metrics") or [])
    rows.append({"platform": platform, "at": at or datetime.now().strftime("%Y-%m-%d %H:%M"),
                 **{k: int(values.get(k) or 0) for k in METRIC_KEYS}})
    job.update(metrics=rows)


def latest_metrics(st: dict) -> dict:
    """每个平台取最近一次记录，再跨平台相加。"""
    last: dict[str, dict] = {}
    for r in st.get("metrics") or []:
        if r["platform"] not in last or r["at"] >= last[r["platform"]]["at"]:
            last[r["platform"]] = r
    tot = {k: 0 for k in METRIC_KEYS}
    for r in last.values():
        for k in METRIC_KEYS:
            tot[k] += int(r.get(k) or 0)
    return tot
