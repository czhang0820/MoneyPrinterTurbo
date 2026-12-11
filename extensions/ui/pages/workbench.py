"""03 创作：一个选题一张作品卡。导演自动识别类型/风格 → 写分镜和/或图文稿 → 逐镜修改或写一句「修改意见」
让 Codex 改 → 「定稿 · 进入制作 →」。也可以「一键全自动」直接做到待发布。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions import adapter, catalog
from extensions.studio import pool, revise, stages
from extensions.ui import carousel_panel, kidsong_panel, storyboard_panel
from extensions.ui.common import (VOICE_NAMES, VOICES, busy, go, header, job_title, link, pick_task, stage_chips,
                                  stage_gate, status_panel)

header("create", "一个选题一张作品卡：导演识别类型和风格 → 写稿 → 你来改（逐镜改或写修改意见）→ 定稿进入制作")

PBS, STS = catalog.playbooks(), catalog.styles()
PB_IDS, ST_IDS = list(PBS), list(STS)


def pb_name(i):
    return f"{PBS[i]['name']}（{i}）" if i in PBS else i


def st_name(i):
    return f"{STS[i]['name']}（{i}）" if i in STS else i


job = pick_task(["create"], allow_new=True, key="pick_create")

# ---------------- 新建 ----------------
if job is None:
    st.subheader("新建作品")
    st.caption("也可以先把选题放进选题池，再从池子里挑着做：")
    link("pool", "🗃️ 打开 02 选题池")
    tab_text, tab_video, tab_file, tab_kid = st.tabs(["一句话 / 链接", "上传视频", "上传文档", "🎵 儿歌动画"])
    with tab_kid:
        kidsong_panel.new_form()
    with tab_text:
        text = st.text_area("主题、一句话或网页链接", height=100,
                            placeholder="例：为什么飞机那么重却能飞起来？ 或 https://…")
    with tab_video:
        vfile = st.file_uploader("视频（转写语音 + 分析画面，成片可直接剪用原视频片段和截图；纯音频只转写）",
                                 type=["mp4", "mov", "mkv", "webm", "mp3", "wav", "m4a"])
    with tab_file:
        dfile = st.file_uploader("文档（txt / md）", type=["txt", "md"])
    out_sel, ckind, csize = carousel_panel.output_controls({}, "_new")
    c1, c2 = st.columns(2)
    landscape = c1.toggle("横屏 16:9（视频）", value=False)
    auto_cls = c2.toggle("自动识别类型和风格", value=True)
    b1, b2, _ = st.columns([1, 1.4, 3])
    go_create = b1.button("开始创作", type="primary")
    go_auto = b2.button("⚡ 一键全自动", help="识别 → 写稿 → 出片/出图 → 发布草稿，一路做到「待发布」，中间不停")
    if go_create or go_auto:
        if vfile is not None:
            p = pool.save_upload(vfile.name, vfile.getbuffer())
            inp = {"kind": "video", "path": str(p)}
        elif dfile is not None:
            p = pool.save_upload(dfile.name, dfile.getbuffer())
            inp = {"kind": "file", "path": str(p)}
        elif text.strip():
            g = pool.guess(text)
            inp = {"kind": "url", "url": g["url"]} if g["kind"] == "url" else {"kind": "text", "text": g["text"]}
        else:
            st.warning("请输入主题、链接或上传文件")
            st.stop()
        from extensions.job import Job
        nj = Job.create(inp)
        nj.update(size=[1920, 1080] if landscape else [1080, 1920], output=out_sel, carousel_kind=ckind,
                  carousel_size=csize, stage="create")
        if not auto_cls:
            nj.update(genre="knowledge_card", style="quote_card", lang="zh")
        if go_auto:
            stages.start_full_auto(nj, classify=auto_cls)
        else:
            nj.start(["ingest", "classify"] if auto_cls else ["ingest"])
        st.session_state["task_id"] = nj.id
        st.rerun()
    st.stop()

# ---------------- 作品卡 ----------------
if stage_gate(job, "create", back=True):
    st.stop()
state = job.state
running = busy(job)
stg = stages.stage_of(state)
stage_chips(stg)
status_panel(job)
if stg == "archived":
    c1, c2 = st.columns([4, 1])
    c1.warning("这个作品已归档（放弃 / 审核未通过）。")
    if c2.button("恢复创作"):
        job.update(stage="create", status="done" if state.get("status") == "rejected" else state.get("status"),
                   review="pending" if state.get("review") == "rejected" else state.get("review"))
        st.rerun()
    st.stop()
if state.get("auto") and running:
    st.info("⚡ 一键全自动进行中：完成后会自动进入「05 发布」的待发布列表。")
if state.get("source") == "radar" and state.get("review") == "pending":
    st.markdown("<span class='badge hot'>📡 热点雷达草稿 · 待审核</span> 改好稿子后点「定稿 · 进入制作」即审核通过。",
                unsafe_allow_html=True)
inp = state.get("input", {})
st.caption(f"任务 {job.id} · 输入：{inp.get('kind')} · "
           f"{(inp.get('text') or inp.get('url') or inp.get('path') or '')[:80]}")

OUT = state.get("output") or "video"
if OUT == "kidsong":
    kidsong_panel.editor(job, running)
    st.stop()
sb = job.storyboard
car = job.carousel
has_draft = bool((OUT in ("video", "both") and sb) or (OUT in ("carousel", "both") and car))
GEN_LABEL = {"video": "写分镜", "carousel": "写图文稿", "both": "写分镜 + 图文稿"}

# ---------------- 导演判断 & 设置 ----------------
cls = state.get("classify")
with st.expander("🎬 导演判断与设置（剧本 / 风格 / 语言 / 角色 / 配音 / 产出）", expanded=not has_draft):
    if cls:
        cols = st.columns(min(5, len(cls["candidates"])) or 1)
        for c, cand in zip(cols, cls["candidates"][:5]):
            c.metric(PBS.get(cand["genre"], {}).get("name", cand["genre"]), f"{cand['confidence'] * 100:.0f}%")
        st.caption(f"判断依据：{cls.get('reason', '')} · 风格置信度 {cls.get('style_confidence', 0) * 100:.0f}%")
    elif state.get("status") != "running" and state.get("content"):
        if st.button("自动识别类型和风格"):
            job.start(["classify"])
            st.rerun()
    with st.form("meta"):
        c1, c2, c3 = st.columns([2, 2, 1])
        g = state.get("genre") or "knowledge_card"
        s = state.get("style") or PBS.get(g, {}).get("default_style", "quote_card")
        genre = c1.selectbox("剧本（内容类型）", PB_IDS, index=PB_IDS.index(g) if g in PB_IDS else 0, format_func=pb_name)
        style = c2.selectbox("风格", ST_IDS, index=ST_IDS.index(s) if s in ST_IDS else 0, format_func=st_name)
        lang = c3.selectbox("语言", ["zh", "en"], index=0 if state.get("lang", "zh") == "zh" else 1)
        topic = st.text_input("选题（给编剧的一句话）",
                              value=state.get("topic") or (state.get("content") or {}).get("text", "")[:200])
        from extensions.characters import rig as chr_rig
        casts = {"": "不用角色（旁白）", **chr_rig.cast_options()}
        cast_ids = list(casts)
        cur_cast = state.get("cast") or ""
        cast = st.selectbox("角色出演（双人 = 对话来讲；单人 = 一个角色出镜讲解；各自配音、对口型）", cast_ids,
                            index=cast_ids.index(cur_cast) if cur_cast in cast_ids else 0, format_func=casts.get)
        if PBS.get(genre, {}).get("needs_research"):
            st.caption("🔎 该剧本会在写稿前自动联网查证，只用带出处的事实。")
        v1, v2, v3 = st.columns([2, 1, 2])
        vopts = [""] + VOICES.get(lang, VOICES["zh"])
        cur_v = state.get("voice") or ""
        vlist = vopts if cur_v in vopts else vopts + [cur_v]
        voice = v1.selectbox("音色", vlist, format_func=lambda v: v and VOICE_NAMES.get(v, v) or "剧本默认",
                             index=vlist.index(cur_v), help="选了角色出演时，角色台词用角色自己的音色")
        pb_rate = PBS.get(genre, {}).get("speech", {}).get("rate", "+0%")
        rate_v = v2.slider("语速 %", -30, 40, int(str(state.get("rate") or pb_rate).replace("%", "") or 0), 5,
                           help=f"剧本默认 {pb_rate}")
        bgms = [""] + ["none"] + [str(p) for p in adapter.bgm_files()]
        cur_b = state.get("bgm") or ""
        bgm = v3.selectbox("背景音乐", bgms, index=bgms.index(cur_b) if cur_b in bgms else 0,
                           format_func=lambda b: "随机" if not b else ("不要背景音乐" if b == "none" else Path(b).name))
        d1, d2 = st.columns([1, 3])
        dur_auto = d1.toggle("AI 判断时长", value=not state.get("duration_target"),
                             help="打开：AI 按内容需要定时长，讲清楚为止，没有上限；关闭：按你设定的秒数写稿")
        dur_v = d2.number_input("视频时长（秒）", min_value=15, max_value=3600, step=15,
                                value=int(state.get("duration_target") or 60),
                                help="关掉左边的“AI 判断时长”才按这个秒数写稿；口播长度偏差超过 25% 时会自动重写一次")
        out_sel, ckind, csize = carousel_panel.output_controls(state, "_meta")
        c1, c2 = st.columns(2)
        save_meta = c1.form_submit_button("保存设置", disabled=running)
        gen_sb = c2.form_submit_button(("重新" if has_draft else "") + GEN_LABEL[OUT], type="primary",
                                       disabled=running)
        if save_meta or gen_sb:
            rate = f"{rate_v:+d}%"
            job.update(genre=genre, style=style, lang=lang, topic=topic, cast=cast, voice=voice or None,
                       rate=None if rate == pb_rate else rate, bgm=bgm or None,
                       duration_target=None if dur_auto else int(dur_v),
                       output=out_sel, carousel_kind=ckind, carousel_size=csize)
            if gen_sb:
                if job.storyboard:
                    revise._backup(job, "storyboard.json")
                if job.carousel:
                    revise._backup(job, "carousel.json")
                job.start(stages.write_steps(out_sel))
            st.rerun()

src_f = job.dir / "input" / "source.json"
if src_f.exists():
    _src = json.loads(src_f.read_text(encoding="utf-8"))
    if _src.get("scenes"):
        with st.expander(f"🎞️ 原视频画面（{_src['duration']:.0f} 秒 · {len(_src['scenes'])} 个场景，可用 source 工具剪用）"):
            st.dataframe([{"#": x["id"], "开始": x["start"], "结束": x["end"], "画面": x.get("desc", ""),
                           "质量": {"good": "好", "ok": "一般", "bad": "差"}.get(x.get("quality"), "")}
                          for x in _src["scenes"]], hide_index=True, width="stretch")
            for sh in _src.get("sheets", []):
                if Path(sh).exists():
                    st.image(sh, width="stretch")

res_f = job.dir / "research.json"
if res_f.exists() or job.needs_research():
    res = json.loads(res_f.read_text(encoding="utf-8")) if res_f.exists() else None
    with st.expander(f"🔎 联网查证（{len(res['facts'])} 条事实 · {len(res['sources'])} 个来源）" if res
                     else "🔎 联网查证（尚未查证）"):
        if res:
            st.caption(f"查证日期 {res.get('checked_at', '')} · 稿子只会使用这些带出处的事实")
            if res.get("summary"):
                st.markdown(res["summary"])
            for f in res["facts"]:
                refs = "、".join(f"[{k + 1}]" for k in f.get("source_ids", []))
                conf = {"high": "🟢", "medium": "🟡", "low": "🟠"}.get(f.get("confidence"), "")
                st.markdown(f"- {conf} {f['claim']} {refs}")
            st.markdown("**来源**")
            for k, src in enumerate(res["sources"]):
                st.markdown(f"[{k + 1}] [{src.get('title') or src['url']}]({src['url']}) "
                            f"{src.get('publisher', '')} {str(src.get('published', ''))[:10]}")
            if res.get("unknowns"):
                st.markdown("**未能确认 / 已剔除**")
                for u in res["unknowns"]:
                    st.caption(f"- {u}")
        if st.button("重新查证" if res else "立即查证", disabled=running, key="redo_research",
                     help="重新查证后，需要再「重新写分镜」才会用上新结果"):
            job.start(["research"])
            st.rerun()

if not has_draft:
    if not running and state.get("genre"):
        st.info(f"确认上方设置后点「{GEN_LABEL[OUT]}」。")
    st.stop()

# ---------------- 修改意见 ----------------
st.subheader("💬 修改意见")
targets = [t for t, ok in (("storyboard", OUT in ("video", "both") and sb),
                           ("carousel", OUT in ("carousel", "both") and car)) if ok]
TNAME = {"storyboard": "视频分镜", "carousel": "图文稿"}
with st.form("revise", clear_on_submit=True):
    fb = st.text_area("用大白话说想怎么改，Codex 会在当前稿子上改（没提到的部分保持不变）", height=80,
                      placeholder="例：开头再抓人一点，用一个反常识的问题；第 3 镜换成数据图；整体口语化一些，删掉最后的总结")
    c1, c2, _ = st.columns([2, 1, 2])
    tgt = c1.radio("改哪个", targets, format_func=TNAME.get, horizontal=True) if len(targets) > 1 else targets[0]
    if c2.form_submit_button("✨ 按意见修改", type="primary", disabled=running) and fb.strip():
        job.start([f"revise_{tgt}"], feedback=fb)
        st.rerun()
hist = list(state.get("revisions") or [])
u1, u2 = st.columns([3, 1])
if hist:
    u1.caption("最近的修改意见：" + " ｜ ".join(f"{TNAME[h['kind']]}：{h['feedback'][:30]}" for h in hist[-3:][::-1]))
undo_t = [t for t in targets if revise.versions(job, t)]
if undo_t and u2.button(f"↶ 撤销上次修改（{TNAME[undo_t[0]]}）", disabled=running):
    revise.undo(job, undo_t[0])
    st.rerun()

# ---------------- 稿子 ----------------
collect = None
if OUT in ("video", "both"):
    st.subheader("🎬 视频分镜")
    if sb:
        collect = storyboard_panel.show(job, running, mode="create")
        c1, c2, c3, _ = st.columns([1, 1, 1.4, 2])
        if c1.button("💾 保存修改", disabled=running):
            job.save_storyboard(collect())
            st.toast("已保存")
            st.rerun()
        if c2.button("🔁 重写分镜", disabled=running, help="让 Codex 重新写一份（会覆盖当前修改，可撤销）"):
            revise._backup(job, "storyboard.json")
            job.start(["storyboard"])
            st.rerun()
        if c3.button("🖼️ 配音 + 关键帧预览", disabled=running, help="先看看每镜画面，不合成成片"):
            job.save_storyboard(collect())
            job.start(["audio", "visuals"], quality="draft")
            st.rerun()
    elif st.button("写分镜", type="primary", disabled=running):
        job.start(["storyboard"])
        st.rerun()

if OUT in ("carousel", "both"):
    if OUT == "both":
        st.divider()
    carousel_panel.editor(job, running)

# ---------------- 交接 ----------------
st.divider()
ready = bool((OUT not in ("video", "both") or sb) and (OUT not in ("carousel", "both") or car))
QUALITY = {"draft": "草稿（快）", "standard": "标准", "high": "高清（慢）"}
c1, c2, c3 = st.columns([2, 1.2, 1])
with c2:
    quality = st.selectbox("画质", list(QUALITY), index=list(QUALITY).index(state.get("quality") or "standard"),
                           format_func=QUALITY.get, key="q_create")
    qa_on = st.toggle("出片自检（多 1–3 分钟）", value=state.get("qa", True), key="qa_create",
                      disabled=OUT == "carousel")
    cv = st.toggle("图文也转成视频", value=bool(state.get("carousel_video")), key="cv_create") if OUT != "video" else False
with c1:
    st.markdown(f"**{job_title(state)[:40]}**")
    st.caption("定稿后自动开始制作（配音、画面、出图、质检、发布草稿），完成后进入「05 发布」。")
    if st.button("✅ 定稿 · 进入制作 →", type="primary", disabled=running or not ready, width="stretch"):
        if collect:
            job.save_storyboard(collect())
        job.update(qa=qa_on, quality=quality, carousel_video=cv)
        stages.start_produce(job, quality=quality)
        go("produce", job.id)
with c3:
    st.write("")
    if st.button("🗑️ 放弃（归档）", disabled=running):
        stages.set_stage(job, "archived")
        st.rerun()
