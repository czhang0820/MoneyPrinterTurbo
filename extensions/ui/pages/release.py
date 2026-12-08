"""05 发布：各平台文案、封面、字幕、图文；发出去后记下平台和链接（→ 已发布，进入 06 数据复盘）。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions.studio import stages
from extensions.ui import carousel_panel
from extensions.ui.common import busy, go, header, job_title, stage_chips, stage_gate, status_panel

header("publish", "出片完成的作品：复制文案、下载封面和成片，发出去后点「标记已发布」记下链接")

js = [j for j in stages.jobs() if j["_stage"] in ("publish", "published")]
todo = [j for j in js if j["_stage"] == "publish"]
done = [j for j in js if j["_stage"] == "published"]

# ---------------- 列表 ----------------
_sel = st.session_state.get("task_id")
_has_sel = bool(_sel and _sel in {j["task_id"] for j in js})


def _cover(j: dict) -> str | None:
    from extensions import settings
    d = settings.task_dir(j["task_id"])
    for p in [*sorted((d / "publish" / "covers").glob("*_9x16.png")), d / "cover.png",
              *((j.get("carousel") or {}).get("files") or [])[:1]]:
        if Path(p).exists():
            return str(p)
    return None


def _grid(items: list[dict], key: str) -> None:
    if not items:
        st.caption("（空）")
        return
    cols = st.columns(8)
    for i, j in enumerate(items):
        with cols[i % 8]:
            with st.container(border=True):
                c = _cover(j)
                if c:
                    st.image(c, width="stretch")
                kinds = {"video": "🎬", "carousel": "🖼️", "both": "🎬🖼️"}.get(j.get("output") or "video")
                st.markdown(f"{kinds} **{job_title(j)[:22]}**")
                pubs = j.get("published") or {}
                if pubs:
                    st.caption(" · ".join(stages.PLATFORMS.get(p, p) for p in pubs))
                cur = st.session_state.get("task_id") == j["task_id"]
                if st.button("✔ 当前" if cur else "打开", key=f"{key}_{j['task_id']}", width="stretch",
                             type="primary" if cur else "secondary"):
                    st.session_state["task_id"] = j["task_id"]
                    st.rerun()


with st.expander(f"📋 全部作品：待发布 {len(todo)} · 已发布 {len(done)}", expanded=not _has_sel):
    tab_todo, tab_done = st.tabs([f"待发布（{len(todo)}）", f"已发布（{len(done)}）"])
    with tab_todo:
        _grid(todo, "t")
    with tab_done:
        _grid(done, "d")

tid = st.session_state.get("task_id")
if not tid or tid not in {j["task_id"] for j in js}:
    if not js:
        st.info("还没有出片完成的作品。")
        st.stop()
    if tid:
        from extensions.job import Job
        if (Job(tid).dir / "job.json").exists():
            st.divider()
            stage_gate(Job(tid), "publish")
    st.caption("点上面作品卡片的「打开」查看发布草稿。")
    st.stop()

from extensions.job import Job  # noqa: E402

job = Job(tid)
state = job.state
running = busy(job)
st.divider()
st.markdown(f"## {job_title(state)[:60]}")
stage_chips(stages.stage_of(state))
status_panel(job)
OUT = state.get("output") or "video"

# ---------------- 标记已发布 ----------------
with st.container(border=True):
    st.markdown("**发布记录**")
    pubs = state.get("published") or {}
    for p, v in pubs.items():
        c1, c2, c3 = st.columns([1, 4, 1])
        c1.markdown(f"✅ {stages.PLATFORMS.get(p, p)}")
        c2.markdown(f"{v.get('at', '')} · " + (f"[{v['url']}]({v['url']})" if v.get("url") else "（没填链接）"))
        if c3.button("撤销", key=f"unpub_{p}"):
            stages.unmark_published(job, p)
            st.rerun()
    with st.form("mark_pub", clear_on_submit=True):
        c1, c2, c3 = st.columns([1, 3, 1])
        plat = c1.selectbox("平台", list(stages.PLATFORMS), format_func=stages.PLATFORMS.get)
        url = c2.text_input("作品链接（可选，方便复盘）", placeholder="https://v.douyin.com/…")
        c3.write("")
        if c3.form_submit_button("标记已发布", type="primary"):
            stages.mark_published(job, plat, url)
            st.rerun()
    if pubs:
        if st.button("📊 去 06 数据复盘记数据 →"):
            go("review", job.id)

# ---------------- 视频发布草稿 ----------------
if OUT in ("video", "both") and state.get("final") and Path(state["final"]).exists():
    st.subheader("🎬 视频")
    c0, c1 = st.columns([1, 3])
    with c0:
        st.video(state["final"])
        with open(state["final"], "rb") as fh:
            st.download_button("下载成片 MP4", fh, file_name=f"{job.id}.mp4", mime="video/mp4")
    with c1:
        pub_f = job.dir / "publish" / "drafts.json"
        pub = json.loads(pub_f.read_text(encoding="utf-8")) if pub_f.exists() else None
        b1, b2, _ = st.columns([1, 1, 3])
        if b1.button("生成 / 更新草稿" if pub else "生成发布草稿", disabled=running, key="pub_make"):
            job.start(["publish"])
            st.rerun()
        if pub and b2.button("重写文案", disabled=running, key="pub_force",
                             help="口播没改时默认复用上次的文案；点这里让 Codex 重新写"):
            from extensions import publish as _pub
            with st.spinner("重写中…"):
                try:
                    _pub.make(job, force=True)
                except Exception as e:  # noqa: BLE001
                    st.error(str(e))
            st.rerun()
        if state.get("publish_error"):
            st.warning("上次整理草稿失败：" + state["publish_error"])
        if pub:
            tabs = st.tabs([d["name"] for d in pub["platforms"]])
            for tab, d in zip(tabs, pub["platforms"]):
                with tab:
                    t1, t2 = st.columns([3, 2])
                    with t1:
                        if d.get("title"):
                            st.markdown(f"**标题**（{len(d['title'])} 字）")
                            st.code(d["title"], language=None)
                        tagline = " ".join(f"#{t}" for t in d["tags"])
                        inline = d["id"] in ("douyin", "xiaohongshu", "tiktok")
                        st.markdown(f"**描述**（{len(d['description'])} 字）")
                        st.code(d["description"] + (f"\n\n{tagline}" if inline else ""), language=None)
                        if not inline:
                            st.markdown("**标签**")
                            st.code(("，" if d["lang"] == "zh" else ", ").join(d["tags"]), language=None)
                        if d.get("category"):
                            st.markdown(f"**建议分区**：{d['category']}")
                        for n in d.get("notes") or []:
                            st.warning(n)
                    with t2:
                        for ratio, path in (d.get("covers") or {}).items():
                            if Path(path).exists():
                                st.image(path, caption=f"封面 {ratio.replace('x', ':')}", width="stretch")
                                with open(path, "rb") as fh:
                                    st.download_button(f"下载封面 {ratio.replace('x', ':')}", fh,
                                                       file_name=Path(path).name, mime="image/png",
                                                       key=f"dl_{d['id']}_{ratio}")
            subs = pub.get("subtitles") or {}
            if subs:
                cols = st.columns(len(subs) + 2)
                for col, (lang, path) in zip(cols, subs.items()):
                    if Path(path).exists():
                        with open(path, "rb") as fh:
                            col.download_button(f"字幕 {lang}.srt", fh, file_name=f"{job.id}_{lang}.srt",
                                                key=f"srt_{lang}")
            st.caption(f"文件夹：`{job.dir / 'publish'}`（发布草稿.md 里是全部文案）")

if OUT in ("carousel", "both"):
    st.subheader("🖼️ 图文")
    carousel_panel.drafts_view(job, running)

st.divider()
if st.button("↩ 退回制作", disabled=running):
    stages.set_stage(job, "produce")
    go("produce", job.id)
