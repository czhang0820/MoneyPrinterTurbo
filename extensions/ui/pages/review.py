"""06 数据复盘：已发布作品手动记录各平台数据（播放/点赞/评论/转发/收藏/涨粉），按产出形式、剧本、风格、平台汇总。"""
from __future__ import annotations

import pandas as pd
import streamlit as st

from extensions import catalog
from extensions.job import Job
from extensions.studio import stages
from extensions.ui.common import header, job_title, open_task

header("review", "发布几天后回来记一下数据，看看哪种类型、风格、平台效果最好，再指导下一轮选题")

PBS, STS = catalog.playbooks(), catalog.styles()
OUTS = {"video": "视频", "carousel": "图文", "both": "视频+图文"}
pubd = [j for j in stages.jobs() if j["_stage"] == "published"]
if not pubd:
    st.info("还没有已发布的作品：在「05 发布」里点「标记已发布」后，作品会出现在这里。")
    st.stop()

# ---------------- 记录数据 ----------------
st.subheader("📝 记录数据")
ids = [j["task_id"] for j in pubd]
cur = st.session_state.get("task_id")
labels = {j["task_id"]: f"{job_title(j)[:36]} · {'、'.join(stages.PLATFORMS.get(p, p) for p in j.get('published') or {})}"
          for j in pubd}
tid = st.selectbox("作品", ids, index=ids.index(cur) if cur in ids else 0, format_func=labels.get)
job = Job(tid)
state = job.state
plats = list(state.get("published") or {}) or list(stages.PLATFORMS)
with st.form("metrics", clear_on_submit=True):
    cols = st.columns(len(stages.METRIC_KEYS) + 1)
    plat = cols[0].selectbox("平台", plats, format_func=lambda p: stages.PLATFORMS.get(p, p))
    vals = {k: c.number_input(n, min_value=0, step=1, key=f"m_{k}") for c, (k, n) in zip(cols[1:], stages.METRIC_KEYS.items())}
    if st.form_submit_button("保存这次数据", type="primary"):
        stages.add_metrics(job, plat, vals)
        st.rerun()
c1, c2 = st.columns([4, 1])
links = " · ".join(f"[{stages.PLATFORMS.get(p, p)}]({v['url']})" for p, v in (state.get("published") or {}).items()
                   if v.get("url"))
if links:
    c1.markdown("作品链接：" + links)
if c2.button("打开作品"):
    open_task(tid)
hist = state.get("metrics") or []
if hist:
    st.dataframe(pd.DataFrame([{"时间": r["at"], "平台": stages.PLATFORMS.get(r["platform"], r["platform"]),
                                **{n: r.get(k, 0) for k, n in stages.METRIC_KEYS.items()}} for r in hist[::-1]]),
                 hide_index=True, width="stretch")

# ---------------- 汇总 ----------------
st.subheader("📊 汇总")
rows = []
for j in pubd:
    m = stages.latest_metrics(j)
    rows.append({"作品": job_title(j)[:30], "形式": OUTS.get(j.get("output") or "video", ""),
                 "剧本": PBS.get(j.get("genre"), {}).get("name", j.get("genre") or ""),
                 "风格": STS.get(j.get("style"), {}).get("name", j.get("style") or ""),
                 "平台": "、".join(stages.PLATFORMS.get(p, p) for p in j.get("published") or {}),
                 "发布": min((v.get("at", "") for v in (j.get("published") or {}).values()), default=""),
                 **{n: m[k] for k, n in stages.METRIC_KEYS.items()},
                 "互动率%": round(100 * (m["likes"] + m["comments"] + m["shares"] + m["favorites"]) / m["views"], 2)
                 if m["views"] else None,
                 "有数据": bool(j.get("metrics"))})
df = pd.DataFrame(rows)
tot = df[list(stages.METRIC_KEYS.values())].sum()
k = st.columns(5)
k[0].metric("已发布作品", len(df))
k[1].metric("有数据的作品", int(df["有数据"].sum()))
k[2].metric("总播放", f"{int(tot['播放']):,}")
k[3].metric("总点赞", f"{int(tot['点赞']):,}")
k[4].metric("总涨粉", f"{int(tot['涨粉']):,}")
st.dataframe(df.drop(columns=["有数据"]).sort_values("播放", ascending=False), hide_index=True, width="stretch")

dd = df[df["有数据"]]
if len(dd):
    st.markdown("**按维度对比（平均每条）**")
    dim = st.radio("维度", ["形式", "剧本", "风格"], horizontal=True)
    agg = dd.groupby(dim).agg(作品数=("作品", "count"), 平均播放=("播放", "mean"), 平均点赞=("点赞", "mean"),
                              平均互动率=("互动率%", "mean")).round(1).sort_values("平均播放", ascending=False)
    c1, c2 = st.columns([1, 1])
    c1.dataframe(agg, width="stretch")
    c2.bar_chart(agg["平均播放"], horizontal=True)
    best = agg.index[0]
    st.caption(f"目前「{best}」的平均播放最高（样本 {int(agg.loc[best, '作品数'])} 条）；样本少时仅供参考。")
else:
    st.caption("记录过数据的作品会在这里按形式 / 剧本 / 风格对比。")
