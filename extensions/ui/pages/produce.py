"""04 制作：配音、画面、合成、质检 / 配图出图；看关键帧、单镜重做；完成后「出片完成 · 去发布 →」。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions import catalog, library, settings
from extensions.studio import stages
from extensions.ui import carousel_panel, kidsong_panel, storyboard_panel
from extensions.ui.common import busy, go, header, job_title, pick_task, stage_chips, stage_gate, status_panel

header("produce", "定稿的作品在这里出片 / 出图：看每镜画面、单镜重做、质检；完成后自动进入待发布")

job = pick_task(["produce"], key="pick_produce")
if job is None:
    st.info("没有制作中的作品。在「03 创作」里点「定稿 · 进入制作」，作品就会来到这里。")
    st.stop()
if stage_gate(job, "produce", also=("publish", "published"), back=True):
    st.stop()

state = job.state
running = busy(job)
stg = stages.stage_of(state)
stage_chips(stg)
status_panel(job)
OUT = state.get("output") or "video"
STS = catalog.styles()
st.markdown(f"### {job_title(state)[:60]}")

# ---------------- 出片设置 ----------------
QUALITY = {"draft": "草稿（快）", "standard": "标准", "high": "高清（慢）"}
with st.container(border=True):
    c1, c2, c3, c4 = st.columns([1.2, 1.2, 1.2, 1.6])
    quality = c1.selectbox("画质", list(QUALITY), index=list(QUALITY).index(state.get("quality") or "standard"),
                           format_func=QUALITY.get)
    qa_on = c2.toggle("出片自检", value=state.get("qa", True), disabled=OUT in ("carousel", "kidsong"),
                      help="关键帧看图自动修 + 成片回听/抽帧质检，约多 1–3 分钟")
    cv = c3.toggle("图文转视频", value=bool(state.get("carousel_video")), disabled=OUT in ("video", "kidsong"))
    has_out = stages._has_output(state)
    if c4.button("🎞️ 重新制作" if has_out else "🎞️ 开始制作", type="primary", disabled=running, width="stretch",
                 help="没改过的镜头和配图走缓存"):
        job.update(qa=qa_on, quality=quality, carousel_video=cv, stage="produce")
        job.start(stages.produce_steps(job.state), quality=quality, stage_after="publish")
        st.rerun()

# ---------------- 视频 ----------------
if OUT == "kidsong":
    kidsong_panel.produce_view(job, running)
elif OUT in ("video", "both"):
    sb = job.storyboard
    final = state.get("final")
    if final and Path(final).exists():
        st.subheader("成片")
        rep_f = job.dir / "report.json"
        rep = json.loads(rep_f.read_text(encoding="utf-8")) if rep_f.exists() else {}
        c1, c2 = st.columns([1, 1.4])
        with c1:
            st.video(final)
        with c2:
            if rep:
                sp, ld = rep.get("spec", {}), rep.get("loudness", {})
                stn = STS.get(rep.get("style", ""), {}).get("name", rep.get("style", ""))
                st.markdown(f"**{rep.get('title', '')}**  \n风格：{stn}  \n"
                            f"时长 {sp.get('duration')}s · {sp.get('width')}×{sp.get('height')} · {sp.get('size_mb')} MB  \n"
                            f"响度 {ld.get('final_lufs', ld.get('measured_lufs'))} LUFS · 规格检查 {'✅' if sp.get('pass') else '❌'}")
                q = rep.get("qa")
                if q:
                    st.markdown(f"质检 {'✅ 通过' if q.get('pass') else '⚠️ 需要看看'} · 字错率 {q.get('cer')} · "
                                f"画面 {q.get('visual')}（{q.get('score')} 分）")
                fb = [s for s in rep.get("segments", []) if s["tool"] != s["requested_tool"]]
                if fb:
                    st.caption("降级镜头：" + "，".join(f"{s['id']} {s['requested_tool']}→{s['tool']}" for s in fb))
            with open(final, "rb") as fh:
                st.download_button("下载 MP4", fh, file_name=f"{job.id}.mp4", mime="video/mp4")
            if sb and Path(job.dir / "storyboard.json").stat().st_mtime > Path(final).stat().st_mtime:
                st.info("分镜在上次出片之后改过，点「重新制作」更新成片（没改的镜头走缓存）。")
            with st.popover("⭐ 标记满意，存入案例库"):
                rating = st.slider("评分", 1, 5, 5)
                note = st.text_input("备注（为什么满意）")
                if st.button("存入案例库"):
                    p = library.save(job.id, job.storyboard, note=note, rating=rating)
                    st.success(f"已存入 {p.relative_to(settings.ROOT)}")
        qa_md = job.dir / "qa" / "report.md"
        if qa_md.exists():
            with st.expander("质检报告", expanded=not (rep.get("qa") or {}).get("pass", True)):
                st.markdown(qa_md.read_text(encoding="utf-8"))
                if st.button("重新质检", disabled=running):
                    job.start(["qa_final"])
                    st.rerun()
    if sb:
        with st.expander("🎬 分镜与每镜画面（单镜重做、换画面工具）", expanded=not (final and Path(final).exists())):
            collect = storyboard_panel.show(job, running, mode="produce")
            if st.button("💾 保存分镜修改", disabled=running):
                job.save_storyboard(collect())
                st.rerun()
    else:
        st.warning("还没有分镜：回 03 创作写稿。")

if OUT in ("carousel", "both"):
    if OUT == "both":
        st.divider()
    carousel_panel.pages_view(job, running)

# ---------------- 交接 ----------------
st.divider()
state = job.state
ok = stages._has_output(state)
c1, c2, _ = st.columns([2, 1, 2])
if c1.button("🚀 出片完成 · 去发布 →", type="primary", disabled=running or not ok, width="stretch"):
    if stages.stage_of(state) == "produce":
        stages.set_stage(job, "publish")
    go("publish", job.id)
if c2.button("↩ 退回创作改稿", disabled=running):
    stages.set_stage(job, "create")
    go("create", job.id)
