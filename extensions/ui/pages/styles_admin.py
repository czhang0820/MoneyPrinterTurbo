"""风格与剧本管理：查看 / 编辑 / 新增剧本和风格预设，渲染预览样片，管理案例库。"""
from __future__ import annotations

from pathlib import Path

import streamlit as st
import yaml

from extensions import catalog, library, settings, style_preview, style_reel

st.title("🎨 风格与剧本")

REQUIRED_STYLE = ["id", "name", "palette", "fonts", "motion", "transition", "captions", "hyperframes_brief"]
REQUIRED_PB = ["id", "name", "description", "duration", "speech", "pacing", "structure",
               "visual_tools_allowed", "default_style"]


def editor(kind: str, items: dict, folder: Path, required: list[str]):
    ids = list(items)
    c1, c2 = st.columns([3, 1])
    pick = c1.selectbox(f"选择{kind}", ids, format_func=lambda i: f"{items[i].get('name', i)}（{i}）",
                        key=f"pick_{kind}")
    with c2.popover(f"➕ 新增{kind}"):
        new_id = st.text_input("新 id（英文/下划线）", key=f"newid_{kind}")
        base = st.selectbox("复制自", ids, key=f"base_{kind}")
        if st.button("创建", key=f"create_{kind}") and new_id:
            f = folder / f"{new_id}.yaml"
            if f.exists():
                st.error("已存在")
            else:
                txt = Path(items[base]["_file"]).read_text(encoding="utf-8")
                txt = txt.replace(f"id: {base}", f"id: {new_id}", 1)
                f.write_text(txt, encoding="utf-8")
                st.success(f"已创建 {f.name}")
                st.rerun()
    f = Path(items[pick]["_file"])
    raw = f.read_text(encoding="utf-8")
    txt = st.text_area("YAML", raw, height=480, key=f"yaml_{kind}_{pick}_{int(f.stat().st_mtime)}")
    c1, c2 = st.columns(2)
    if c1.button("校验并保存", type="primary", key=f"save_{kind}"):
        try:
            data = yaml.safe_load(txt)
            miss = [k for k in required if k not in data]
            if miss:
                st.error(f"缺少字段：{miss}")
            elif data["id"] != pick:
                st.error("id 必须与文件名一致；要改名请新增后删除旧的")
            else:
                f.write_text(txt, encoding="utf-8")
                st.success("已保存")
                st.rerun()
        except yaml.YAMLError as e:
            st.error(f"YAML 语法错误：{e}")
    return pick, c2


tab_s, tab_p, tab_l = st.tabs(["风格预设", "剧本库", "案例库"])

with tab_s:
    sts = catalog.styles()
    pick, col = editor("风格", sts, settings.STYLE_DIR, REQUIRED_STYLE)
    st.divider()
    st.markdown("**预览样片**")
    b1, b2 = st.columns(2)
    if b1.button("完整效果样片（全屏图 + 要点卡 + 金句卡，含字幕/转场/质感，约 3 分钟）", key="reel_btn"):
        with st.spinner("渲染中…（之后走缓存）"):
            try:
                st.session_state[f"reel_{pick}"] = style_reel.reel(pick)
            except Exception as e:
                st.error(f"样片失败：{e}")
    if b2.button("只看卡片（约 30 秒）", key="prev_btn"):
        with st.spinner("渲染中…"):
            try:
                st.session_state[f"prev_{pick}"] = style_preview.preview(pick)
            except Exception as e:
                st.error(f"预览失败：{e}")
    reel_png = sorted((settings.STORAGE / "_previews" / pick).glob("reel_*.png"), key=lambda f: f.stat().st_mtime)
    rv = st.session_state.get(f"reel_{pick}") or (
        {"png": str(reel_png[-1]), "mp4": str(reel_png[-1].with_suffix(".mp4"))} if reel_png else None)
    if rv and Path(rv["mp4"]).exists():
        c1, c2 = st.columns([3, 2])
        c1.image(rv["png"], width="stretch")
        c2.video(rv["mp4"])
    pv = st.session_state.get(f"prev_{pick}")
    if pv:
        c1, c2 = st.columns(2)
        c1.image(pv["png"], width=300)
        c2.video(pv["mp4"])
    st.divider()
    st.markdown("**全部风格一览**（完整效果样片；命令行 `python -m extensions.style_reel` 可一次渲染全部）")
    cols = st.columns(3)
    k = 0
    for sid in sts:
        pngs = sorted((settings.STORAGE / "_previews" / sid).glob("reel_*.png"), key=lambda f: f.stat().st_mtime)
        if pngs:
            cols[k % 3].image(str(pngs[-1]), caption=f"{sts[sid]['name']}（{sid}）", width="stretch")
            k += 1

with tab_p:
    pbs = catalog.playbooks()
    pick_p, _ = editor("剧本", pbs, settings.PLAYBOOK_DIR, REQUIRED_PB)
    p = pbs[pick_p]
    st.caption(f"默认风格 {p.get('default_style')} · 备选 {p.get('alt_styles', [])} · "
               f"时长 {p.get('duration')} · 需要查证：{p.get('needs_research', False)}")

with tab_l:
    its = library.items()
    st.caption(f"共 {len(its)} 个满意案例；生成同类内容时会随机挑 1–2 个高分案例作为参考示例。")
    for it in its:
        sb = it["storyboard"]
        with st.expander(f"⭐{it.get('rating')} · {sb.get('genre')} · {sb.get('title')} · {it.get('saved')}"):
            st.caption(it.get("note") or "")
            for s in sb.get("segments", []):
                st.markdown(f"- **{s.get('role')}**：{s.get('narration')}")
            if st.button("从案例库移除", key=f"rm_{it['_file']}"):
                library.remove(it["_file"])
                st.rerun()
