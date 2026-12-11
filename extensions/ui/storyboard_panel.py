"""分镜卡片编辑器（03 创作 / 04 制作共用）。

mode="create"：改文案/画面设计、删除/复制镜头；mode="produce"：看关键帧、单镜重做。
返回 collect()，调用方在按钮里先保存当前编辑。
"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions import catalog
from extensions.director.storyboard import usable_tools
from extensions.job import Job
from extensions.ui.common import tool_status
from extensions.visuals import available_tools


def show(job: Job, running: bool, mode: str = "create"):
    state, sb = job.state, job.storyboard
    PBS = catalog.playbooks()
    tl = {t["id"]: t for t in job.timeline}
    ver = int(Path(job.dir / "storyboard.json").stat().st_mtime)  # 分镜变化后刷新控件
    c1, c2 = st.columns([3, 1])
    sb_title = c1.text_input("标题", sb.get("title", ""), key=f"title_{ver}")
    sb_cover = c2.text_input("封面字", sb.get("cover_text", ""), key=f"cover_{ver}")
    has_src = (state.get("content") or {}).get("kind") == "video" and (job.dir / "input" / "source.json").exists()
    tools_all = sorted((set(available_tools()) - {"duo", "source"})
                       | set(usable_tools(PBS.get(sb.get("genre"), {}), state.get("cast"), has_src)))
    tool_ok = tool_status()

    def tool_label(t: str) -> str:
        ok, _ = tool_ok.get(t, (True, ""))
        return t if ok else f"{t}（本机不可用，会降级）"

    cast_chars = {}
    if state.get("cast"):
        from extensions.characters import rig as chr_rig
        cast_chars = {k: v.get("name", k) for k, v in chr_rig.load(state["cast"])["characters"].items()}
    total = sum(t.get("duration", 0) for t in tl.values())
    est = sum(float(s.get("duration_hint") or 0) for s in sb["segments"])
    st.caption(f"{len(sb['segments'])} 个镜头 · " + (f"配音总长 {total:.1f}s" if total else f"预计约 {est:.0f}s")
               + (f" · 目标 {sb['target_seconds']}s（" + ("AI 判断：" + sb.get("duration_reason", "") if sb.get("duration_auto", True)
                                                      else "你设定的") + "）" if sb.get("target_seconds") else ""))

    edits, actions = [], {}
    for i, seg in enumerate(sb["segments"]):
        t = tl.get(seg["id"], {})
        vis = t.get("visual") or {}
        with st.container(border=True):
            show_img = mode == "produce" or (vis.get("first_frame") and Path(vis["first_frame"]).exists())
            if show_img:
                left, right = st.columns([1, 3])
            else:
                right = st.container()
            if show_img:
                with left:
                    if vis.get("first_frame") and Path(vis["first_frame"]).exists():
                        st.image(vis["first_frame"], width="stretch")
                    else:
                        st.caption("（未渲染）")
                    if vis:
                        fb = "" if vis.get("tool") == vis.get("requested_tool") else f" ← 降级自 {vis.get('requested_tool')}"
                        st.caption(f"画面：{vis.get('tool')}{fb}")
            with right:
                head = f"**{i + 1}. {seg.get('role', '')}** · {seg['id']}"
                if t:
                    head += f" · {t.get('start', 0):.1f}s 起 · {t.get('duration', 0):.1f}s"
                st.markdown(head)
                if seg.get("screen"):
                    st.caption("🎬 " + seg["screen"])
                speaker = seg.get("speaker", "")
                if cast_chars:
                    sp_ids = list(cast_chars)
                    speaker = st.selectbox("谁来说", sp_ids, key=f"spk_{seg['id']}_{ver}", format_func=cast_chars.get,
                                           index=sp_ids.index(speaker) if speaker in sp_ids else 0)
                nar = st.text_area("口播", seg["narration"], key=f"nar_{seg['id']}_{ver}", height=80)
                c1, c2 = st.columns([2, 1])
                ost = c1.text_input("画面大字", seg.get("on_screen_text", ""), key=f"ost_{seg['id']}_{ver}")
                tool = c2.selectbox("画面工具", tools_all, key=f"tool_{seg['id']}_{ver}", format_func=tool_label,
                                    index=tools_all.index(seg["visual_tool"]) if seg.get("visual_tool") in tools_all else 0)
                with st.expander("画面设计（visual_spec JSON）"):
                    spec_txt = st.text_area("spec", json.dumps(seg.get("visual_spec", {}), ensure_ascii=False, indent=1),
                                            key=f"spec_{seg['id']}_{ver}", height=160, label_visibility="collapsed")
                if vis.get("errors"):
                    st.caption("⚠️ " + "；".join(vis["errors"]))
                if mode == "produce":
                    if st.button("单镜重做", key=f"redo_{seg['id']}_{ver}", disabled=running,
                                 help="只重新配音 + 重渲这一镜画面；成片要再点「重新出片」才会更新（其他镜头走缓存，很快）"):
                        actions = {"redo": i}
                else:
                    b1, b2, _ = st.columns([1, 1, 4])
                    if b1.button("删除", key=f"del_{seg['id']}_{ver}", disabled=running or len(sb["segments"]) <= 3):
                        actions = {"delete": i}
                    if b2.button("复制", key=f"dup_{seg['id']}_{ver}", disabled=running):
                        actions = {"dup": i}
            try:
                spec = json.loads(spec_txt)
            except json.JSONDecodeError:
                spec = seg.get("visual_spec", {})
                st.error(f"{seg['id']} 的 visual_spec 不是合法 JSON，已保留原值")
            edits.append({**seg, "narration": nar, "on_screen_text": ost, "visual_tool": tool, "visual_spec": spec,
                          "speaker": speaker})

    def collect() -> dict:
        new = dict(sb)
        new.update(title=sb_title, cover_text=sb_cover, segments=edits)
        return new

    if actions:
        new = collect()
        if "redo" in actions:
            job.save_storyboard(new)
            job.start(["audio", f"segment:{actions['redo']}"])
        elif "delete" in actions:
            new["segments"].pop(actions["delete"])
            job.save_storyboard(new)
        elif "dup" in actions:
            i = actions["dup"]
            cp = dict(new["segments"][i])
            cp["id"] = f"{cp['id']}b"
            new["segments"].insert(i + 1, cp)
            job.save_storyboard(new)
        st.rerun()
    return collect
