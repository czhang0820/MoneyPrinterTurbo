"""「图文」部分：editor（03 创作：写稿/改稿）→ pages_view（04 制作：配图出图、转视频）→ drafts_view（05 发布：文案）。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions.carousel import images as cimages
from extensions.carousel import writer

KINDS = {"article": "长文图文（小红书式，自动分页）", "gallery": "图集轮播（抖音式，大图配短文）"}
SIZES = {"3:4": "3:4（1080×1440，小红书 / 抖音通用）", "9:16": "9:16（1080×1920，抖音全屏）"}
SRC_NAMES = {"none": "不要图", "ai": "AI 生图", "stock": "图库照片", "frame": "原视频截图",
             "chart": "数据图", "diagram": "图解", "code": "代码"}
BLOCK_NAMES = {"h2": "小标题", "p": "段落", "quote": "金句", "list": "列表", "stat": "数字", "image": "配图"}


def output_controls(state: dict, key: str = "") -> tuple[str, str, str]:
    """产出 / 体裁 / 尺寸 选择控件（输入页和设置表单共用）。"""
    outs = {"video": "🎬 视频", "carousel": "🖼️ 图文", "both": "🎬+🖼️ 都要"}
    c1, c2, c3 = st.columns([2, 2, 2])
    cur = state.get("output") or "video"
    out = c1.radio("产出", list(outs), index=list(outs).index(cur), format_func=outs.get, horizontal=True, key=f"out{key}")
    kind = c2.selectbox("图文体裁", list(KINDS), format_func=KINDS.get, key=f"ckind{key}",
                        index=list(KINDS).index(state.get("carousel_kind") or "article"), disabled=out == "video")
    sizes = list(SIZES)
    default = state.get("carousel_size") or ("3:4" if kind == "article" else "9:16")
    size = c3.selectbox("图片尺寸", sizes, format_func=SIZES.get, index=sizes.index(default) if default in sizes else 0,
                        key=f"csize{key}", disabled=out == "video" or kind == "article",
                        help="长文固定 3:4；图集可选 3:4 或 9:16")
    return out, kind, "3:4" if kind == "article" else size


def _img_editor(img: dict, key: str, allowed: list[str]) -> dict:
    srcs = ["none"] + allowed
    cur = img.get("source") or "none"
    c1, c2 = st.columns([1, 3])
    src = c1.selectbox("配图来源", srcs if cur in srcs else srcs + [cur], format_func=lambda s: SRC_NAMES.get(s, s),
                       index=(srcs if cur in srcs else srcs + [cur]).index(cur), key=f"src_{key}")
    new = dict(img, source=src)
    if src in ("ai", "stock", "none"):  # 表单里切换来源不会即时刷新：两个都给
        new["prompt"] = c2.text_area("AI 生图：画面描述（英文）", img.get("prompt", ""), height=70, key=f"pr_{key}")
        new["query"] = c2.text_input("图库照片：检索词（英文）", img.get("query", ""), key=f"q_{key}")
    elif src == "frame":
        new["t"] = c2.number_input("截图时间（秒）", 0.0, 36000.0, float(img.get("t") or 0), 0.5, key=f"t_{key}")
    elif src in cimages.TOOL_SOURCES:
        raw = c2.text_area("spec（JSON）", json.dumps(img.get("spec") or {}, ensure_ascii=False, indent=1), height=120,
                           key=f"sp_{key}")
        try:
            new["spec"] = json.loads(raw)
        except json.JSONDecodeError:
            st.error("JSON 格式不对，未保存这一项")
    if src != "none":
        new["caption"] = st.text_input("图注", img.get("caption", ""), key=f"cap_{key}")
    f = img.get("file")
    if f and Path(f).exists() and src == img.get("source"):
        st.image(f, width=220)
    if img.get("error"):
        st.caption(f"⚠️ 上次配图失败：{img['error'][:200]}")
    if any(new.get(k) != img.get(k) for k in ("source", "prompt", "query", "t", "spec")):
        new["file"], new["error"] = "", ""
    return new


def _edit(job, c: dict, running: bool, render_btn: bool = False) -> None:
    ver = int((job.dir / "carousel.json").stat().st_mtime)
    allowed = writer.image_sources((job.dir / "input" / "source.json").exists())
    with st.form(f"cform_{ver}"):
        c1, c2 = st.columns([3, 2])
        c["title"] = c1.text_input("标题", c.get("title", ""))
        cv = c["cover"]
        cv["kicker"] = c2.text_input("封面小标签", cv.get("kicker", ""))
        cv["title"] = st.text_input("封面大字（[[ ]] 包住的词显示为强调色）", cv.get("title", ""))
        cv["subtitle"] = st.text_input("封面副标题", cv.get("subtitle", ""))
        with st.expander("封面配图"):
            cv["image"] = _img_editor(cv.get("image") or {}, "cover", allowed)
        if c["kind"] == "article":
            st.markdown("**正文**（[[ ]] 包住的词显示为强调色；类型选“删除”可去掉这一块）")
            new_blocks = []
            for i, b in enumerate(c.get("blocks", [])):
                with st.container(border=True):
                    t1, t2 = st.columns([1, 5])
                    typ = t1.selectbox("类型", list(BLOCK_NAMES) + ["删除"], key=f"bt_{i}",
                                       index=list(BLOCK_NAMES).index(b["type"]), format_func=lambda x: BLOCK_NAMES.get(x, x),
                                       label_visibility="collapsed")
                    if typ == "删除":
                        continue
                    b = dict(b, type=typ)
                    if typ == "image":
                        with t2:
                            b["image"] = _img_editor(b.get("image") or {"source": "ai"}, f"b{i}", allowed)
                    elif typ == "list":
                        b["text"] = t2.text_input("引导语", b.get("text", ""), key=f"bx_{i}")
                        b["items"] = [x.strip() for x in t2.text_area("条目（一行一条）", "\n".join(b.get("items") or []),
                                                                      key=f"bi_{i}").splitlines() if x.strip()]
                    elif typ == "stat":
                        b["value"] = t2.text_input("数字", b.get("value", ""), key=f"bv_{i}")
                        b["text"] = t2.text_input("说明", b.get("text", ""), key=f"bx_{i}")
                    else:
                        h = 140 if typ == "p" else 68
                        b["text"] = t2.text_area("文字", b.get("text", ""), height=h, key=f"bx_{i}",
                                                 label_visibility="collapsed")
                    new_blocks.append(b)
            add = st.selectbox("在末尾新增一块", ["", "p", "h2", "quote", "list", "stat", "image"],
                               format_func=lambda x: BLOCK_NAMES.get(x, "（不新增）"))
            if add:
                new_blocks.append({"type": add, "text": "", "items": [], "value": "",
                                   "image": {"source": "ai", "prompt": "", "query": "", "t": 0, "spec": {}, "caption": ""}
                                   if add == "image" else None})
            c["blocks"] = new_blocks
        else:
            st.markdown("**每张图**")
            new = []
            for i, s in enumerate(c.get("slides", [])):
                with st.container(border=True):
                    a1, a2, a3 = st.columns([1, 3, 1])
                    s["kicker"] = a1.text_input("小标签", s.get("kicker", ""), key=f"sk_{i}")
                    s["heading"] = a2.text_input("标题", s.get("heading", ""), key=f"sh_{i}")
                    drop = a3.checkbox("删除这张", key=f"sd_{i}")
                    s["text"] = st.text_area("补充文字", s.get("text", ""), height=68, key=f"st_{i}")
                    s["image"] = _img_editor(s.get("image") or {}, f"s{i}", allowed)
                    if not drop:
                        new.append(s)
            if st.checkbox("在末尾新增一张"):
                new.append({"kicker": "", "heading": "新的一张", "text": "",
                            "image": {"source": "ai", "prompt": "", "query": "", "t": 0, "spec": {}, "caption": ""}})
            c["slides"] = new
        st.markdown("**结尾页**")
        c["summary"] = [x.strip() for x in st.text_area("要点（一行一条）", "\n".join(c.get("summary") or []),
                                                        height=100).splitlines() if x.strip()]
        c["question"] = st.text_input("互动提问", c.get("question", ""))
        c["hashtags"] = [x.strip().lstrip("#") for x in st.text_input("话题（空格分隔）", " ".join(c.get("hashtags") or [])).split()
                         if x.strip()]
        b1, b2 = st.columns(2)
        save = b1.form_submit_button("💾 保存修改", disabled=running)
        go = b2.form_submit_button("保存并出图", type="primary", disabled=running) if render_btn else False
        if save or go:
            c["words"] = writer.count_words(writer.text_of(c), c.get("lang", "zh"))
            c["read_min"] = writer.read_minutes(c["words"], c.get("lang", "zh"))
            job.save_carousel(c)
            if go:
                job.start(["carousel", "carousel_publish"])
            st.rerun()


def editor(job, running: bool) -> None:
    """03 创作：写图文稿 / 编辑。"""
    kind, size = job.carousel_opts()
    st.subheader("🖼️ 图文稿")
    c = job.carousel
    if not c:
        st.caption(f"体裁：{KINDS[kind]} · {size}")
        if st.button("写图文稿", type="primary", disabled=running, key="c_write"):
            job.start(["carousel_write"])
            st.rerun()
        return
    if c.get("kind") != kind:
        st.warning(f"当前稿子是「{KINDS.get(c.get('kind'), '')}」，设置里选的是「{KINDS[kind]}」：点“重写图文稿”生效。")
    b1, _ = st.columns([1, 4])
    if b1.button("🔁 重写图文稿", disabled=running, key="c_rewrite", help="让 Codex 重新写一份（会覆盖当前修改）"):
        job.start(["carousel_write"])
        st.rerun()
    st.caption(f"{KINDS.get(c.get('kind'), '')} · 全文约 {c.get('words', 0)} 字 · 阅读约 {c.get('read_min', 1)} 分钟 · "
               f"配图 {len(cimages.all_images(c))} 张")
    _edit(job, c, running)


def pages_view(job, running: bool) -> None:
    """04 制作：出图、预览、下载、转视频。"""
    state = job.state
    c = job.carousel
    st.subheader("🖼️ 图文")
    if not c:
        st.warning("还没有图文稿：回 03 创作写稿。")
        return
    info = state.get("carousel") or {}
    b1, b2, _ = st.columns([1, 1, 3])
    if b1.button("出图" if not info.get("files") else "重新出图", type="primary", disabled=running, key="c_render",
                 help="配图有缓存，只改文字时很快"):
        job.start(["carousel", "carousel_publish"])
        st.rerun()
    if info.get("files") and b2.button("转成视频", disabled=running, key="c_video",
                                       help="每页做成推拉镜头 + 左滑转场 + 背景音乐（不配音）"):
        job.start(["carousel_video"])
        st.rerun()
    with st.expander("✏️ 小改图文稿（大改请退回创作）"):
        _edit(job, c, running, render_btn=True)
    files = [f for f in info.get("files") or [] if Path(f).exists()]
    if files:
        st.markdown(f"**成图**（{len(files)} 页 · {info.get('size')} · 风格 {info.get('style')} · {info.get('at', '')}）"
                    + (f" · ⚠️ {info['images_failed']} 张配图失败（页面已去掉这些图）" if info.get("images_failed") else ""))
        cols = st.columns(5)
        for i, f in enumerate(files):
            cols[i % 5].image(f, caption=f"{i + 1}/{len(files)}", width="stretch")
        _downloads(job, info)


def _downloads(job, info: dict) -> None:
    d1, d2 = st.columns([1, 2])
    z = info.get("zip")
    if z and Path(z).exists():
        d1.download_button("下载全部图片（zip）", lambda: Path(z).read_bytes(), file_name=Path(z).name,
                           mime="application/zip", key=f"c_zip_{job.id}")
    d2.caption(f"文件夹：`{job.dir / 'carousel' / 'pages'}`")
    v = info.get("video")
    if v and Path(v).exists():
        st.markdown(f"**图文视频**（{info.get('video_duration', 0):.0f} 秒）")
        vc1, vc2 = st.columns([1, 2])
        vc1.video(v)
        vc2.download_button("下载图文视频", lambda: Path(v).read_bytes(), file_name=f"{job.id}_图文.mp4",
                            mime="video/mp4", key=f"c_vdl_{job.id}")


def drafts_view(job, running: bool) -> None:
    """05 发布：图文文案 + 图片下载。"""
    state = job.state
    info = state.get("carousel") or {}
    files = [f for f in info.get("files") or [] if Path(f).exists()]
    if not files:
        st.caption("还没有出图。")
        return
    st.markdown("**图文发布草稿**（小红书 / 抖音图文；封面就是第 1 张）")
    cols = st.columns(8)
    for i, f in enumerate(files[:8]):
        cols[i].image(f, width="stretch")
    _downloads(job, info)
    pub_f = job.dir / "carousel" / "drafts.json"
    pub = json.loads(pub_f.read_text(encoding="utf-8")) if pub_f.exists() else None
    if st.button("重写发布文案" if pub else "生成发布文案", disabled=running, key="c_pub"):
        from extensions.carousel import publish as cpub
        with st.spinner("写文案中…"):
            try:
                cpub.make(job, force=bool(pub))
            except Exception as e:  # noqa: BLE001
                st.error(str(e))
        st.rerun()
    if state.get("carousel_publish_error"):
        st.warning("上次整理图文草稿失败：" + state["carousel_publish_error"])
    if pub and pub.get("platforms"):
        tabs = st.tabs([d["name"] for d in pub["platforms"]])
        for tab, d in zip(tabs, pub["platforms"]):
            with tab:
                if d.get("title"):
                    st.markdown(f"**标题**（{len(d['title'])} 字）")
                    st.code(d["title"], language=None)
                st.markdown(f"**正文**（{len(d['description'])} 字）")
                st.code(d["description"] + "\n\n" + " ".join(f"#{t}" for t in d["tags"]), language=None)
                for n in d.get("notes") or []:
                    st.warning(n)
