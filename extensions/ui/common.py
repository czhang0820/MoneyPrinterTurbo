"""界面公共工具：流水线导航、顶部数据卡片、任务选择、状态轮询、样式。"""
from __future__ import annotations

import time
from pathlib import Path

import streamlit as st

from extensions import settings
from extensions.job import Job, is_running

UI = Path(__file__).resolve().parent / "pages"

# 流水线页面（编号即顺序）与全局工具页面
PIPELINE = [
    ("radar", "01 选题发现", "📡", "radar.py"),
    ("pool", "02 选题池", "🗃️", "pool.py"),
    ("create", "03 创作", "✍️", "workbench.py"),
    ("produce", "04 制作", "🎬", "produce.py"),
    ("publish", "05 发布", "🚀", "release.py"),
    ("review", "06 数据复盘", "📊", "review.py"),
]
TOOLS = [
    ("gallery", "作品库", "🎞️", "gallery.py"),
    ("batch", "批量进度", "🗂️", "batch.py"),
    ("styles", "风格与剧本", "🎨", "styles_admin.py"),
    ("system", "系统设置", "⚙️", "system.py"),
]
PAGE_FILE = {k: UI / f for k, _, _, f in PIPELINE + TOOLS}
PAGE_TITLE = {k: f"{i} {t}" for k, t, i, _ in PIPELINE + TOOLS}
STAGE_PAGE = {"create": "create", "produce": "produce", "publish": "publish", "published": "publish",
              "archived": "create"}


# ---------------- 导航 ----------------
def go(page: str, task_id: str | None = None) -> None:
    if task_id:
        st.session_state["task_id"] = task_id
    st.switch_page(str(PAGE_FILE[page]))


def open_task(task_id: str) -> None:
    """按任务所处阶段打开对应页面。"""
    from extensions.studio import stages
    go(STAGE_PAGE[stages.stage_of(Job(task_id).state)], task_id)


def link(page: str, label: str | None = None, **kw) -> None:
    try:
        st.page_link(str(PAGE_FILE[page]), label=label or PAGE_TITLE[page], **kw)
    except Exception:  # noqa: BLE001  单独运行页面（AppTest）时没有导航
        st.caption(label or PAGE_TITLE[page])


# ---------------- 样式 ----------------
CSS = """
<style>
.block-container {padding-top: 2.2rem; max-width: 1400px;}
.kpi {border-radius: 14px; padding: 12px 16px 6px; background: rgba(127,127,127,.06);
      border: 1px solid rgba(127,127,127,.18); position: relative; overflow: hidden;}
.kpi.active {border-color: #ff6a3d; box-shadow: 0 0 0 1px #ff6a3d inset;}
.kpi .n {font-size: 2rem; font-weight: 700; line-height: 1.1;}
.kpi .l {font-size: .85rem; opacity: .7;}
.kpi .bar {position: absolute; left: 0; top: 0; bottom: 0; width: 4px;}
.stage-chips {display: flex; gap: 6px; flex-wrap: wrap; margin: 2px 0 10px;}
.stage-chips span {padding: 3px 12px; border-radius: 999px; font-size: .82rem; border: 1px solid rgba(127,127,127,.3);
                   opacity: .55;}
.stage-chips span.done {opacity: .85;}
.stage-chips span.cur {background: #ff6a3d; color: #fff; border-color: #ff6a3d; opacity: 1; font-weight: 600;}
.badge {display: inline-block; padding: 1px 8px; border-radius: 6px; font-size: .78rem; margin-right: 4px;
        background: rgba(127,127,127,.14);}
.badge.hot {background: #ffe3d6; color: #b33a12;} .badge.ok {background: #dcf5e3; color: #17663a;}
.badge.warn {background: #fff1c2; color: #7a5a00;} .badge.run {background: #dde8ff; color: #1d47a8;}
.page-sub {opacity: .65; margin-top: -10px; margin-bottom: 8px;}
</style>
"""


def css() -> None:
    st.markdown(CSS, unsafe_allow_html=True)


# ---------------- 顶部数据卡片 ----------------
@st.cache_data(ttl=2, show_spinner=False)
def kpis() -> dict:
    from extensions.studio import pool, stages
    c = stages.counts()
    try:
        from extensions.radar import store
        since = time.time() - 24 * 3600
        with store.conn() as db:
            hot = db.execute("SELECT COUNT(*) FROM items WHERE status='new' AND first_seen>=?", (since,)).fetchone()[0]
    except Exception:  # noqa: BLE001
        hot = 0
    return {"hot": hot, "pool": pool.count("pool"), **c}


KPI_CARDS = [("hot", "今日新热点", "radar", "#ff6a3d"), ("pool", "选题池", "pool", "#f2a93b"),
             ("create", "创作中", "create", "#7a6cf0"), ("produce", "制作中", "produce", "#3b82f6"),
             ("publish", "待发布", "publish", "#14b8a6"), ("published", "已发布", "review", "#22c55e")]


def header(page: str, subtitle: str = "") -> None:
    """流水线页面通用页头：样式 + 标题 + 六个数据卡片（点击进入对应阶段）。"""
    css()
    st.title(PAGE_TITLE[page])
    if subtitle:
        st.markdown(f"<div class='page-sub'>{subtitle}</div>", unsafe_allow_html=True)
    k = kpis()
    cols = st.columns(len(KPI_CARDS))
    for col, (key, label, target, color) in zip(cols, KPI_CARDS):
        with col:
            act = " active" if target == page else ""
            st.markdown(f"<div class='kpi{act}'><div class='bar' style='background:{color}'></div>"
                        f"<div class='n'>{k.get(key, 0)}</div><div class='l'>{label}</div></div>",
                        unsafe_allow_html=True)
            link(target, "查看 →")


def stage_chips(stage: str) -> None:
    order = ["create", "produce", "publish", "published"]
    names = {"create": "03 创作", "produce": "04 制作", "publish": "05 待发布", "published": "已发布"}
    cur = order.index(stage) if stage in order else -1
    html = "".join(f"<span class='{'cur' if i == cur else ('done' if i < cur else '')}'>{names[s]}</span>"
                   for i, s in enumerate(order))
    st.markdown(f"<div class='stage-chips'>{html}</div>", unsafe_allow_html=True)


# ---------------- 任务 ----------------
def job_title(j: dict) -> str:
    return str(j.get("title") or j.get("topic") or j.get("radar_title") or (j.get("input") or {}).get("text") or
               (j.get("input") or {}).get("url") or Path((j.get("input") or {}).get("path") or "").name or j.get("task_id"))


def job_label(j: dict) -> str:
    return f"{j.get('task_id')} · {job_title(j)[:24]} · {j.get('status', '')}"


def pick_task(stages_: list[str], allow_new: bool = False, key: str = "pick") -> Job | None:
    """当前阶段的任务下拉框（共用 session_state["task_id"]，在各阶段页面之间带着走）。"""
    from extensions.studio import stages
    js = [j for j in stages.jobs() if j["_stage"] in stages_]
    if "task_id" not in st.session_state and st.query_params.get("task"):
        st.session_state["task_id"] = st.query_params.get("task")
    cur = st.session_state.get("task_id")
    if cur and not (settings.STORAGE / cur / "job.json").exists():
        cur = st.session_state["task_id"] = None
    ids = [j["task_id"] for j in js]
    labels = {j["task_id"]: f"{job_title(j)[:30]} · {j['task_id'][4:13]}" + (" · ⏳" if is_running(j["task_id"]) else "")
              for j in js}
    if cur and cur not in ids:  # 当前任务在别的阶段：也放进来，页面里提示跳转
        ids.insert(0, cur)
        st_ = Job(cur).state
        labels[cur] = f"{job_title(st_)[:30]} · {stages.NAMES[stages.stage_of(st_)]}"
    opts = (["__new__"] if allow_new else []) + ids
    if not opts:
        return None
    if cur is None and not allow_new and ids:
        cur = st.session_state["task_id"] = ids[0]
    # 下拉框的值完全由 session_state["task_id"] 决定（先写状态再渲染、不传 index），刷新后不会跳回默认项
    wkey = f"_{key}_sel"
    want = cur if cur in opts else opts[0]
    if st.session_state.get(wkey) != want:
        st.session_state[wkey] = want
    pick = st.selectbox("任务", opts, key=wkey, format_func=lambda i: "➕ 新建" if i == "__new__" else labels.get(i, i),
                        on_change=lambda: st.session_state.update(
                            task_id=None if st.session_state[wkey] == "__new__" else st.session_state[wkey]))
    cur = None if want == "__new__" else want
    new = None if pick == "__new__" else pick
    if new != cur:
        st.session_state["task_id"] = new
        st.rerun()
    if new:
        st.query_params["task"] = new
    elif "task" in st.query_params:
        del st.query_params["task"]
    return Job(new) if new else None


def stage_gate(job: Job, page: str, also: tuple = (), back: bool = False) -> bool:
    """任务不在本页阶段时提示并给跳转按钮。also 里的阶段照常显示本页；返回 True 表示本页应停止。"""
    from extensions.studio import stages
    s = stages.stage_of(job.state)
    if STAGE_PAGE.get(s) == page:
        return False
    target = STAGE_PAGE[s]
    c1, c2, c3 = st.columns([4, 1.3, 1.3])
    c1.info(f"这个任务当前在「{stages.NAMES[s]}」阶段。")
    if c2.button(f"去 {PAGE_TITLE[target]} →", type="primary", key=f"goto_{page}"):
        go(target, job.id)
    if back and c3.button("↩ 退回到本阶段", key=f"back_{page}", disabled=busy(job),
                          help="例如出片后想大改稿子：退回创作，改完再定稿"):
        stages.set_stage(job, {"create": "create", "produce": "produce", "publish": "publish"}[page])
        st.rerun()
    return s not in also


def status_panel(job: Job, key: str = "status") -> None:
    """后台任务状态；状态变化时整页刷新。"""

    @st.fragment(run_every=2)
    def _panel():
        stt = job.state
        status = stt.get("status", "")
        prev = st.session_state.get(f"_{key}_{job.id}")
        running = status == "running" and is_running(job.id)
        if status == "running" and not is_running(job.id):
            status = "interrupted"
        if running:
            p = float(stt.get("progress") or 0)
            st.progress(max(0.02, p), text=f"⏳ 正在{stt.get('step', '')}…" + (f" {int(p * 100)}%" if p else ""))
        elif status == "error":
            st.error(f"上一步失败：{stt.get('error', '')}")
        elif status == "interrupted":
            st.warning("上次运行被中断（界面重启？），可以重新点击对应按钮继续。")
        if prev is not None and prev != status and not running:
            st.session_state[f"_{key}_{job.id}"] = status
            st.rerun(scope="app")
        st.session_state[f"_{key}_{job.id}"] = status

    _panel()


def busy(job: Job | None) -> bool:
    return bool(job and is_running(job.id))


# 常用 edge-tts 音色（界面下拉用；其他音色可直接写进 job.json 的 voice）
VOICE_NAMES = {
    "zh-CN-YunxiNeural": "云希（男，年轻自然）", "zh-CN-XiaoxiaoNeural": "晓晓（女，温暖）",
    "zh-CN-XiaoyiNeural": "晓伊（女，活泼）", "zh-CN-YunjianNeural": "云健（男，激昂）",
    "zh-CN-YunyangNeural": "云扬（男，新闻播报）", "zh-CN-YunxiaNeural": "云夏（男孩）",
    "zh-CN-liaoning-XiaobeiNeural": "晓北（女，东北话）", "zh-CN-shaanxi-XiaoniNeural": "晓妮（女，陕西话）",
    "en-US-AndrewMultilingualNeural": "Andrew (male, warm)", "en-US-AvaMultilingualNeural": "Ava (female, bright)",
    "en-US-BrianMultilingualNeural": "Brian (male, casual)", "en-US-EmmaMultilingualNeural": "Emma (female, cheerful)",
    "en-US-GuyNeural": "Guy (male, news)", "en-US-AriaNeural": "Aria (female, clear)",
}
VOICES = {"zh": [v for v in VOICE_NAMES if v.startswith("zh-")], "en": [v for v in VOICE_NAMES if v.startswith("en-")]}


@st.cache_data(ttl=60, show_spinner=False)
def tool_status() -> dict:
    """{工具: (能否使用, 原因)}，缓存 60 秒（检查 ComfyUI 等要发请求）。"""
    from extensions.visuals.base import available_tools, tool_ready
    return {t: tool_ready(t) for t in available_tools()}
