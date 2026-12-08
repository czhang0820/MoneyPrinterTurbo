"""02 选题池：收藏的热点、手动选题、链接、上传的视频/文档、对标作品；单个开始创作，或多选批量全自动生产。"""
from __future__ import annotations

from datetime import datetime

import pandas as pd
import streamlit as st

from extensions import batch
from extensions.studio import pool
from extensions.ui import carousel_panel
from extensions.ui.common import go, header, open_task

header("pool", "想做的选题都先放这里：挑一个开始创作，或勾选多个一键批量生产到「待发布」")

tab_list, tab_add, tab_bench, tab_used = st.tabs(["🗃️ 选题", "➕ 添加选题", "🎯 对标账号", "📁 已用 / 归档"])

# ---------------- 添加 ----------------
with tab_add:
    with st.form("add_topics", clear_on_submit=True):
        txt = st.text_area("一行一个：主题、网页链接或抖音/小红书分享口令", height=140,
                           placeholder="为什么冬天静电特别多？\nhttps://www.example.com/article\n4.38 复制打开抖音，看看【…】 https://v.douyin.com/…")
        c1, c2 = st.columns([2, 1])
        note = c1.text_input("创作备注（可选，会带给编剧）", placeholder="例：面向小白，多用生活类比")
        tags = c2.text_input("标签（可选）", placeholder="科普 AI")
        if st.form_submit_button("加入选题池", type="primary"):
            n = 0
            for line in txt.splitlines():
                if line.strip():
                    g = pool.guess(line)
                    pool.add(g["title"], kind=g["kind"], text=g.get("text", ""), url=g.get("url", ""), note=note, tags=tags)
                    n += 1
            st.success(f"已加入 {n} 个选题")
    with st.form("add_upload", clear_on_submit=True):
        f = st.file_uploader("或上传视频 / 文档作为选题（视频会转写语音、分析画面，可剪用原片段）",
                             type=["mp4", "mov", "mkv", "webm", "mp3", "wav", "m4a", "txt", "md"])
        title = st.text_input("选题标题（可选，默认用文件名）")
        if st.form_submit_button("上传并加入") and f is not None:
            p = pool.save_upload(f.name, f.getbuffer())
            kind = "video" if p.suffix.lower() in pool.VIDEO_EXT else "file"
            pool.add(title or p.stem, kind=kind, path=str(p), source="upload")
            st.success("已加入")

# ---------------- 对标账号 ----------------
with tab_bench:
    st.caption("记下你要对标的账号；看到他们的好作品，把作品链接作为选题加进来（抖音反爬，不做自动监控）。")
    from extensions.studio.stages import PLATFORMS
    with st.form("add_bench", clear_on_submit=True):
        c1, c2, c3 = st.columns([2, 1, 3])
        name = c1.text_input("账号名")
        plat = c2.selectbox("平台", list(PLATFORMS), format_func=PLATFORMS.get)
        url = c3.text_input("主页链接（可选）")
        bnote = st.text_input("备注（定位、擅长什么）")
        if st.form_submit_button("添加对标账号") and name.strip():
            pool.add_benchmark(name, plat, url, bnote)
            st.rerun()
    bms = pool.benchmarks()
    for b in bms:
        with st.container(border=True):
            c1, c2 = st.columns([4, 1])
            link_md = f"[{b['name']}]({b['url']})" if b.get("url") else b["name"]
            c1.markdown(f"**{link_md}** · {PLATFORMS.get(b['platform'], b['platform'])}  \n<small>{b.get('note') or ''}</small>",
                        unsafe_allow_html=True)
            if c2.button("删除", key=f"bdel_{b['id']}"):
                pool.delete_benchmark(b["id"])
                st.rerun()
            with st.form(f"bw_{b['id']}", clear_on_submit=True):
                w1, w2, w3 = st.columns([3, 2, 1])
                wl = w1.text_input("作品链接 / 分享口令", key=f"wl_{b['id']}", label_visibility="collapsed",
                                   placeholder="作品链接或分享口令")
                wn = w2.text_input("想借鉴什么", key=f"wn_{b['id']}", label_visibility="collapsed",
                                   placeholder="想借鉴什么（选题/结构/开头…）")
                if w3.form_submit_button("加为选题") and wl.strip():
                    g = pool.guess(wl)
                    pool.add(f"[对标·{b['name']}] {g['title']}"[:120], kind=g["kind"], text=g.get("text", ""),
                             url=g.get("url", ""), source="benchmark", source_ref=b["id"], note=wn)
                    st.toast("已加入选题池")
    if not bms:
        st.info("还没有对标账号。")


# ---------------- 选题列表 ----------------
def _table(rows: list[dict]) -> pd.DataFrame:
    return pd.DataFrame([{"选": False, "标题": r["title"], "类型": pool.KINDS.get(r["kind"], r["kind"]),
                          "来源": pool.SOURCES.get(r["source"], r["source"]), "备注": r.get("note") or "",
                          "标签": r.get("tags") or "",
                          "加入": datetime.fromtimestamp(r["created"]).strftime("%m-%d %H:%M"), "id": r["id"]}
                         for r in rows])


with tab_list:
    rows = pool.items("pool")
    if not rows:
        st.info("选题池是空的：在「➕ 添加选题」里加，或去「01 选题发现」把热点收进来。")
    else:
        c1, c2 = st.columns([1, 3])
        src_f = c1.selectbox("来源", ["全部"] + list(pool.SOURCES), format_func=lambda s: pool.SOURCES.get(s, s))
        kw = c2.text_input("搜索", placeholder="标题 / 备注 / 标签")
        if src_f != "全部":
            rows = [r for r in rows if r["source"] == src_f]
        if kw:
            rows = [r for r in rows if kw in (r["title"] + (r.get("note") or "") + (r.get("tags") or ""))]
        df = st.data_editor(_table(rows), hide_index=True, width="stretch", key="pool_tbl",
                            column_config={"选": st.column_config.CheckboxColumn(width="small"),
                                           "标题": st.column_config.TextColumn(width="large"),
                                           "id": None},
                            disabled=["类型", "来源", "加入"])
        sel = [r["id"] for _, r in df.iterrows() if r["选"]]
        st.caption(f"共 {len(rows)} 个 · 已选 {len(sel)} 个（勾选左侧方框；标题、备注、标签可直接改，改完点「保存修改」）")

        with st.container(border=True):
            out_sel, ckind, csize = carousel_panel.output_controls({}, "_pool")
            c1, c2, c3, c4 = st.columns([1.2, 1.4, 1, 1])
            if c1.button("✍️ 开始创作", type="primary", disabled=len(sel) != 1, help="选 1 个：开作品卡进入 03 创作"):
                nj = pool.to_job(sel[0], output=out_sel, carousel_kind=ckind, carousel_size=csize)
                go("create", nj.id)
            if c2.button(f"⚡ 批量全自动（{len(sel)}）", disabled=not sel,
                         help="每个选题一路做到「待发布」：识别 → 写稿 → 出片/出图 → 发布草稿；进度在「批量进度」"):
                tasks = []
                for tid in sel:
                    t = pool.get(tid)
                    tasks.append({**pool.batch_task(t), "output": out_sel, "carousel_kind": ckind,
                                  "carousel_size": csize, "publish": True, "qa": True})
                b = batch.create({"tasks": tasks}, name=f"选题池 {len(tasks)} 条 · {datetime.now():%m-%d %H:%M}")
                for tid in sel:
                    pool.update(tid, status="used")
                batch.start(b["id"])
                go("batch")
            if c3.button("💾 保存修改"):
                for _, r in df.iterrows():
                    pool.update(r["id"], title=r["标题"], note=r["备注"], tags=r["标签"])
                st.toast("已保存")
                st.rerun()
            if c4.button("📁 归档", disabled=not sel):
                for tid in sel:
                    pool.update(tid, status="archived")
                st.rerun()

# ---------------- 已用 / 归档 ----------------
with tab_used:
    used = pool.items("used", 200) + pool.items("archived", 200)
    if not used:
        st.caption("（空）")
    for r in used[:200]:
        c1, c2, c3 = st.columns([5, 1, 1])
        c1.markdown(f"{'✅' if r['status'] == 'used' else '📁'} {r['title'][:60]}  "
                    f"<small>{pool.SOURCES.get(r['source'], '')}</small>", unsafe_allow_html=True)
        if r.get("task_id") and c2.button("打开作品", key=f"uo_{r['id']}"):
            open_task(r["task_id"])
        if c3.button("放回池子", key=f"ur_{r['id']}"):
            pool.update(r["id"], status="pool")
            st.rerun()
