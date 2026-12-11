"""批量任务：一行一个主题（或 YAML）→ 统一默认设置 → 后台逐条出片 + 自检 → 进度与结果汇总。"""
from __future__ import annotations

from pathlib import Path

import streamlit as st

from extensions import adapter, batch, catalog
from extensions.characters import rig

from extensions.ui.common import css  # noqa: E402

css()
st.title("🗂️ 批量进度")
st.caption("选题池里勾选多个点「批量全自动」会在这里显示进度；也可以直接粘贴主题列表 / YAML 新建批量。")
UI = Path(__file__).resolve().parent
PBS, STS = catalog.playbooks(), catalog.styles()

tab_new, tab_list = st.tabs(["新建批次", "批次列表"])

with tab_new:
    st.caption("一行一个主题/链接；或粘贴 YAML（见下方示例）。每条都会：读取 → 分类 → 分镜 → 配音 → 画面 → 关键帧自检 → 合成 → 成片质检。")
    text = st.text_area("任务", height=220, placeholder="为什么飞机能飞起来？\n高压锅为什么能把饭煮得更快？\nhttps://example.com/article")
    c = st.columns(4)
    pb = c[0].selectbox("剧本", ["auto"] + list(PBS), format_func=lambda i: "自动判断" if i == "auto" else f"{PBS[i]['name']}（{i}）")
    sty = c[1].selectbox("风格", ["auto"] + list(STS), format_func=lambda i: "按剧本/自动" if i == "auto" else f"{STS[i]['name']}（{i}）")
    quality = c[2].selectbox("画质", ["standard", "draft", "high"])
    workers = c[3].number_input("并行数", 1, 3, 1, help="codex 和渲染都很吃资源，建议 1")
    c3 = st.columns(4)
    lang = c3[0].selectbox("语言", ["auto", "zh", "en"], format_func={"auto": "自动", "zh": "中文", "en": "英文"}.get)
    casts = {"": "不用角色", **rig.cast_options()}
    cast = c3[1].selectbox("角色出演", list(casts), format_func=casts.get)
    bgms = [str(p) for p in adapter.bgm_files()]
    bgm = c3[2].selectbox("背景音乐", ["random", "none"] + bgms,
                          format_func=lambda b: {"random": "随机", "none": "不要"}.get(b, Path(b).name))
    name = c3[3].text_input("批次名", "")
    c2 = st.columns(4)
    qa = c2[0].checkbox("自检（关键帧 + 成片质检）", value=True)
    landscape = c2[1].checkbox("横屏 16:9")
    publish = c2[2].checkbox("整理各平台发布草稿", value=True)
    dur = c2[3].number_input("视频时长（秒，0 = AI 判断）", 0, 3600, 0, 15)
    c4 = st.columns(4)
    outs = {"video": "🎬 视频", "carousel": "🖼️ 图文", "both": "都要"}
    output = c4[0].selectbox("产出", list(outs), format_func=outs.get)
    ckind = c4[1].selectbox("图文体裁", ["article", "gallery"], disabled=output == "video",
                            format_func={"article": "长文图文", "gallery": "图集轮播"}.get)
    csize = c4[2].selectbox("图集尺寸", ["9:16", "3:4"], disabled=output == "video" or ckind == "article")
    cvideo = c4[3].checkbox("图文再转成视频", disabled=output == "video")
    with st.expander("YAML 示例"):
        st.code(batch.__doc__.split("tasks.yaml：")[1].split("python -m")[0], language="yaml")
    if st.button("开始批量", type="primary", disabled=not text.strip()):
        spec = batch.parse(text)
        if not spec["tasks"]:
            st.error("没有解析到任务")
        else:
            for t in spec["tasks"]:
                t.setdefault("playbook", pb)
                t.setdefault("style", sty)
                t.setdefault("quality", quality)
                t.setdefault("qa", qa)
                t.setdefault("landscape", landscape)
                t.setdefault("lang", lang)
                t.setdefault("bgm", bgm)
                t.setdefault("publish", publish)
                t.setdefault("output", output)
                t.setdefault("carousel_kind", ckind)
                t.setdefault("carousel_size", csize)
                t.setdefault("carousel_video", cvideo)
                if cast:
                    t.setdefault("cast", cast)
                if dur:
                    t.setdefault("duration", int(dur))
            b = batch.create(spec, name)
            batch.start(b["id"], int(workers))
            st.success(f"已开始批次 {b['id']}（{len(b['items'])} 条），在「批次列表」查看进度")

with tab_list:
    @st.fragment(run_every=5)
    def _list():
        bs = batch.list_batches(20)
        if not bs:
            st.info("还没有批次")
            return
        for b in bs:
            running = batch.is_running(b["id"])
            cnt = batch.summary(b)
            done = cnt.get("done", 0)
            with st.expander(f"{b['name']} · {b['id']} · {'运行中' if running else b['status']} · "
                             f"{done}/{len(b['items'])} 完成" + (f" · 失败 {cnt['error']}" if cnt.get("error") else ""),
                             expanded=running):
                st.progress(done / max(1, len(b["items"])))
                rows = []
                for it in b["items"]:
                    q = it.get("qa") or {}
                    rows.append({"#": it["n"], "主题": it.get("title") or it["task"].get("topic") or it["task"].get("url")
                                 or it["task"].get("file"), "状态": it["status"], "任务": it.get("task_id") or "",
                                 "时长": it.get("duration"), "图文页数": it.get("pages"), "质检": ("✅" if q.get("pass") else "⚠️") if q else "",
                                 "字错率": q.get("cer"), "画面分": q.get("score"), "用时(s)": it.get("elapsed"),
                                 "错误": it.get("error", "")[:80]})
                st.dataframe(rows, hide_index=True, width="stretch")
                cc = st.columns(3)
                if not running and b["status"] in ("partial", "running", "pending") and \
                        cc[0].button("继续/重试未完成", key=f"rs_{b['id']}"):
                    batch.start(b["id"])
                    st.rerun()
                ids = [it["task_id"] for it in b["items"] if it.get("task_id")]
                if ids:
                    pick = cc[1].selectbox("打开任务", ids, key=f"pk_{b['id']}")
                    if cc[2].button("打开作品", key=f"op_{b['id']}"):
                        from extensions.ui.common import open_task
                        open_task(pick)
                for it in b["items"]:
                    if it.get("final") and Path(it["final"]).exists() and it["status"] == "done":
                        st.caption(f"#{it['n']} {it.get('title', '')}：{it['final']}")

    _list()
