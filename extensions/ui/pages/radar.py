"""01 选题发现（热点雷达）：热点列表 → 收藏到选题池 / 直接创作 / 写草稿待审核 → 订阅源编辑 → 定时任务。"""
from __future__ import annotations

import subprocess
import threading
from datetime import datetime
from pathlib import Path

import streamlit as st
import yaml

from extensions import catalog, settings
from extensions.job import Job, is_running
from extensions.radar import draft, fetch, store
from extensions.studio import pool
from extensions.ui.common import go, header, open_task

header("radar", "Google 新闻 / 趋势和各大热榜自动抓取；好选题收进选题池，或直接开始创作")
STATUS_CN = {"new": "新", "pooled": "已入池", "used": "已创作", "drafting": "写稿中", "review": "待审核",
             "approved": "已通过", "produced": "已出片", "ignored": "已忽略", "failed": "失败"}
_BG: dict[str, threading.Thread] = st.session_state.setdefault("_radar_bg", {})


def open_in_workbench(tid: str):
    open_task(tid)


def bg(name: str, fn, *a):
    th = threading.Thread(target=fn, args=a, daemon=True)
    th.start()
    _BG[name] = th


def ts(x):
    return datetime.fromtimestamp(x).strftime("%m-%d %H:%M") if x else ""


for r in store.list_items("approved", 100):
    if r.get("task_id"):
        draft.sync_status(r["task_id"])

running_bg = [k for k, t in _BG.items() if t.is_alive()]
if running_bg:
    st.info("后台进行中：" + "、".join(running_bg) + "（完成后点「刷新」）")

tab_hot, tab_review, tab_feeds, tab_task = st.tabs(["🔥 热点", "📝 待审核", "⚙️ 订阅源", "⏰ 定时任务"])

# ---------------- 热点 ----------------
with tab_hot:
    c1, c2, c3, c4 = st.columns([1, 1, 1, 2])
    if c1.button("立即抓取", type="primary", disabled="抓取" in running_bg):
        with st.spinner("抓取中…"):
            res = fetch.run_fetch()
        ok = sum(1 for v in res["feeds"].values() if v["ok"])
        st.success(f"{ok}/{len(res['feeds'])} 个源成功；新增 {res['new']}，合并 {res['merged']}，过滤 {res['filtered']}")
        for fid, v in res["feeds"].items():
            if not v["ok"]:
                st.warning(f"{fid}：{v['error']}")
    if c2.button("刷新"):
        st.rerun()
    show = c3.selectbox("状态", ["new", "全部"] + [s for s in STATUS_CN if s != "new"],
                        format_func=lambda s: STATUS_CN.get(s, s))
    kw = c4.text_input("搜索", placeholder="标题关键词")
    genre_opts = ["news_flash", "auto"] + [p for p in catalog.playbooks() if p != "news_flash"]
    genre = st.selectbox("草稿使用剧本", genre_opts, format_func=lambda g: "自动判断" if g == "auto" else
                         f"{catalog.playbook(g)['name']}（{g}）")
    rows = store.list_items(None if show == "全部" else show, 300)
    if kw:
        rows = [r for r in rows if kw in r["title"]]
    st.caption(f"{len(rows)} 条；分数 = 源权重 × 榜单名次，多个榜单同时出现会加分")
    for r in rows[:120]:
        with st.container(border=True):
            a, b = st.columns([5, 2])
            title = f"[{r['title']}]({r['link']})" if r.get("link") else r["title"]
            a.markdown(f"**{title}**  \n<small>{r['feeds']} · 名次 {r['best_rank']} · 分数 {r['score']:.2f} · "
                       f"出现 {r['hits']} 次 · {ts(r['first_seen'])} · {STATUS_CN.get(r['status'], r['status'])}</small>",
                       unsafe_allow_html=True)
            if r.get("summary"):
                a.caption(r["summary"][:160])
            bb = b.columns(2)
            if r["status"] in ("new", "failed", "ignored"):
                if bb[0].button("⭐ 入选题池", key=f"p_{r['id']}", type="primary"):
                    pool.add_radar(r)
                    store.set_status(r["id"], "pooled")
                    st.toast("已收进选题池")
                    st.rerun()
                if bb[1].button("✍️ 直接创作", key=f"c_{r['id']}", help="开一张作品卡，进入 03 创作"):
                    nj = pool.to_job(pool.add_radar(r))
                    go("create", nj.id)
                bb = b.columns(2)
                if bb[0].button("写草稿", key=f"d_{r['id']}", help="后台自动：读取→分类→联网查证→分镜，约 3–8 分钟；写完在「待审核」里看"):
                    store.set_status(r["id"], "drafting")
                    bg(f"草稿:{r['title'][:12]}", draft.draft_item, r["id"], genre)
                    st.rerun()
                if r["status"] != "ignored" and bb[1].button("忽略", key=f"i_{r['id']}"):
                    store.set_status(r["id"], "ignored")
                    st.rerun()
            elif r.get("task_id"):
                if bb[0].button("打开", key=f"o_{r['id']}"):
                    open_in_workbench(r["task_id"])
            if r["status"] == "failed" and r.get("note"):
                b.caption(f"失败：{r['note'][:80]}")

# ---------------- 待审核 ----------------
with tab_review:
    pend = draft.pending_reviews()
    others = [j for j in Job.list(200) if j.get("source") == "radar" and j.get("review") == "approved"]
    st.caption("草稿只到分镜为止；审核通过后才会配音、渲染画面并合成。也可以先在 03 创作里改分镜再定稿。")
    if not pend:
        st.info("暂无待审核草稿。")
    for j in pend:
        job = Job(j["task_id"])
        sb = job.storyboard or {}
        res = job.research or {}
        with st.container(border=True):
            st.markdown(f"### {sb.get('title') or j.get('radar_title')}")
            st.caption(f"热点：{j.get('radar_title')} · 任务 {j['task_id']} · 剧本 {j.get('genre')} · 风格 {j.get('style')}")
            if sb.get("hook"):
                st.markdown(f"**开场：** {sb['hook']}")
            with st.expander(f"分镜 {len(sb.get('segments', []))} 镜 / 查证事实 {len(res.get('facts', []))} 条", expanded=True):
                for i, s in enumerate(sb.get("segments", [])):
                    st.markdown(f"{i + 1}. `{s.get('visual_tool')}` {s.get('narration')}")
                if res.get("facts"):
                    st.markdown("**查证事实**")
                    for f in res["facts"]:
                        st.markdown(f"- {f.get('claim')} <small>{f.get('source_ids')}</small>", unsafe_allow_html=True)
                for src in res.get("sources", []):
                    st.markdown(f"- [{src.get('title')}]({src.get('url')}) {src.get('published', '')}")
                if res.get("unknowns"):
                    st.warning("未能证实：" + "；".join(res["unknowns"]))
            c = st.columns(4)
            q = c[3].selectbox("画质", ["standard", "draft", "high"], key=f"q_{j['task_id']}")
            if c[0].button("✅ 通过并出片", key=f"ap_{j['task_id']}", type="primary"):
                draft.approve(j["task_id"], quality=q)
                st.toast("已开始出片，可在 04 制作查看进度")
                st.rerun()
            if c[1].button("✏️ 去 03 创作修改", key=f"ed_{j['task_id']}"):
                open_in_workbench(j["task_id"])
            if c[2].button("❌ 不通过", key=f"rj_{j['task_id']}"):
                draft.reject(j["task_id"])
                st.rerun()
    if others:
        st.subheader("已通过")
        for j in others[:20]:
            stt = "运行中" if is_running(j["task_id"]) else j.get("status")
            c = st.columns([5, 1])
            c[0].markdown(f"{j.get('title') or j.get('radar_title')} · `{j['task_id']}` · {stt}")
            if c[1].button("打开", key=f"op_{j['task_id']}"):
                open_in_workbench(j["task_id"])

# ---------------- 订阅源 ----------------
with tab_feeds:
    txt = fetch.FEEDS_FILE.read_text(encoding="utf-8")
    new_txt = st.text_area("feeds.yaml", txt, height=480)
    c = st.columns(3)
    if c[0].button("保存", type="primary"):
        try:
            cfg = yaml.safe_load(new_txt)
            assert isinstance(cfg.get("feeds"), list), "缺少 feeds 列表"
            for f in cfg["feeds"]:
                assert {"id", "type"} <= set(f), f"源缺少 id/type：{f}"
            fetch.FEEDS_FILE.write_text(new_txt, encoding="utf-8")
            st.success("已保存")
        except Exception as e:
            st.error(f"格式错误：{e}")
    cfg = fetch.load_config()
    fid = c[1].selectbox("测试源", [f["id"] for f in cfg["feeds"]])
    if c[2].button("测试抓取"):
        feed = next(f for f in cfg["feeds"] if f["id"] == fid)
        try:
            items, via = fetch.fetch_feed(feed, cfg)
            st.success(f"{len(items)} 条，来自 {via}")
            st.dataframe([{k: x[k] for k in ("rank", "title", "link")} for x in items], hide_index=True)
        except Exception as e:
            st.error(str(e))
    st.caption("RSSHub 实例（按顺序故障转移）：" + "、".join(cfg.get("rsshub_instances", [])))
    st.subheader("最近抓取记录")
    st.dataframe([{"时间": ts(r["at"]), "源": r["feed"], "成功": bool(r["ok"]), "条数": r["count"], "实例": r["via"],
                   "错误": r["error"]} for r in store.last_runs(40)], hide_index=True)

# ---------------- 定时任务 ----------------
with tab_task:
    ps1 = settings.ROOT / "scripts" / "radar_task.ps1"

    def ps(*args) -> str:
        r = subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", str(ps1), *args],
                           capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=60,
                           env={**__import__("os").environ, "PYTHONIOENCODING": "utf-8"})
        return (r.stdout + r.stderr).strip()

    st.markdown("定时任务只做 **抓取 + 写草稿**，不会自动出片；草稿出现在「待审核」里等你确认。")
    st.code(ps("status") or "（无输出）")
    c = st.columns(3)
    hours = c[0].number_input("间隔（小时）", 1, 24, 3)
    n = c[1].number_input("每次草稿数", 0, 10, 3)
    cc = st.columns(3)
    if cc[0].button("注册 / 更新计划任务", type="primary"):
        st.code(ps("register", "-EveryHours", str(hours), "-Drafts", str(n)))
    if cc[1].button("立即运行一次"):
        st.code(ps("run"))
    if cc[2].button("删除计划任务"):
        st.code(ps("unregister"))
    st.caption("也可以在 PowerShell 里手动执行：")
    st.code(f'powershell -ExecutionPolicy Bypass -File "{ps1}" register -EveryHours 3 -Drafts 3', language="powershell")
    logs = sorted((settings.STORAGE / "_radar" / "logs").glob("radar-*.log"))
    if logs:
        st.subheader(f"日志 {logs[-1].name}")
        st.code("\n".join(logs[-1].read_text(encoding="utf-8", errors="replace").splitlines()[-40:]))
