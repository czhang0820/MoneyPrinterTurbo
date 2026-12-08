"""智能工作台：输入 → 自动识别类型和风格（可改）→ 分镜卡片（逐镜编辑/换工具/单镜重做）
→ 关键帧预览 → 出片 → 标记满意存入案例库。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions import adapter, catalog, library, settings
from extensions.director.storyboard import usable_tools
from extensions.job import Job
from extensions.ui import carousel_panel
from extensions.ui.common import VOICE_NAMES, VOICES, busy, job_label, status_panel, tool_status
from extensions.visuals import available_tools

st.title("🎬 智能工作台")

PBS, STS = catalog.playbooks(), catalog.styles()
PB_IDS, ST_IDS = list(PBS), list(STS)


def pb_name(i):
    return f"{PBS[i]['name']}（{i}）" if i in PBS else i


def st_name(i):
    return f"{STS[i]['name']}（{i}）" if i in STS else i


# ---------------- 任务选择 ----------------
with st.sidebar:
    st.subheader("任务")
    jobs = Job.list(60)
    ids = ["（新建）"] + [j["task_id"] for j in jobs]
    labels = {j["task_id"]: job_label(j) for j in jobs}
    if "task_id" not in st.session_state and st.query_params.get("task"):
        st.session_state["task_id"] = st.query_params.get("task")
    cur = st.session_state.get("task_id")
    idx = ids.index(cur) if cur in ids else 0
    pick = st.selectbox("当前任务", ids, index=idx, format_func=lambda i: labels.get(i, i))
    new_cur = None if pick == "（新建）" else pick
    if new_cur != cur:
        st.session_state["task_id"] = new_cur
        st.rerun()

task_id = st.session_state.get("task_id")
if task_id and not (settings.STORAGE / task_id / "job.json").exists():
    task_id = st.session_state["task_id"] = None
if task_id:
    st.query_params["task"] = task_id
elif "task" in st.query_params:
    del st.query_params["task"]
job = Job(task_id) if task_id else None
running = busy(job)

# ---------------- 1. 输入 ----------------
if job is None:
    st.subheader("① 输入")
    tab_text, tab_video, tab_file = st.tabs(["一句话 / 链接", "上传视频", "上传文档"])
    with tab_text:
        text = st.text_area("主题、一句话或网页链接", height=100,
                            placeholder="例：为什么飞机那么重却能飞起来？ 或 https://…")
    with tab_video:
        vfile = st.file_uploader("视频（转写语音 + 分析画面，成片可直接剪用原视频片段和截图；纯音频只转写）", type=["mp4", "mov", "mkv", "webm", "mp3", "wav", "m4a"])
    with tab_file:
        dfile = st.file_uploader("文档（txt / md）", type=["txt", "md"])
    out_sel, ckind, csize = carousel_panel.output_controls({}, "_new")
    c1, c2 = st.columns(2)
    landscape = c1.toggle("横屏 16:9（视频）", value=False)
    auto = c2.toggle("自动识别类型和风格", value=True)
    if st.button("开始分析", type="primary"):
        up_dir = settings.STORAGE / "_uploads"
        up_dir.mkdir(parents=True, exist_ok=True)
        if vfile is not None:
            p = up_dir / vfile.name
            p.write_bytes(vfile.getbuffer())
            inp = {"kind": "video", "path": str(p)}
        elif dfile is not None:
            p = up_dir / dfile.name
            p.write_bytes(dfile.getbuffer())
            inp = {"kind": "file", "path": str(p)}
        elif text.strip():
            t = text.strip()
            inp = {"kind": "url", "url": t} if t.startswith(("http://", "https://")) and " " not in t \
                else {"kind": "text", "text": t}
        else:
            st.warning("请输入主题、链接或上传文件")
            st.stop()
        nj = Job.create(inp)
        nj.update(size=[1920, 1080] if landscape else [1080, 1920], output=out_sel, carousel_kind=ckind, carousel_size=csize)
        if auto:
            nj.start(["ingest", "classify"])
        else:
            nj.update(genre="knowledge_card", style="quote_card", lang="zh")
            nj.start(["ingest"])
        st.session_state["task_id"] = nj.id
        st.rerun()
    st.stop()

state = job.state
status_panel(job)
if state.get("source") == "radar" and state.get("review") == "pending":
    st.info(f"📡 热点雷达草稿（{state.get('radar_title', '')}），待审核：改好分镜后点「出片」即视为审核通过。")
inp = state.get("input", {})
st.caption(f"任务 {job.id} · 输入：{inp.get('kind')} · "
           f"{(inp.get('text') or inp.get('url') or inp.get('path') or '')[:80]}")

# ---------------- 2. 类型与风格 ----------------
st.subheader("② 内容类型与风格")
cls = state.get("classify")
if cls:
    cols = st.columns(min(5, len(cls["candidates"])) or 1)
    for c, cand in zip(cols, cls["candidates"][:5]):
        c.metric(PBS.get(cand["genre"], {}).get("name", cand["genre"]), f"{cand['confidence'] * 100:.0f}%")
    st.caption(f"判断依据：{cls.get('reason', '')} · 风格置信度 {cls.get('style_confidence', 0) * 100:.0f}%")
elif state.get("status") != "running":
    if state.get("content") and st.button("自动识别类型和风格"):
        job.start(["classify"])
        st.rerun()

with st.form("meta"):
    c1, c2, c3 = st.columns([2, 2, 1])
    g = state.get("genre") or "knowledge_card"
    s = state.get("style") or PBS.get(g, {}).get("default_style", "quote_card")
    genre = c1.selectbox("剧本（内容类型）", PB_IDS, index=PB_IDS.index(g) if g in PB_IDS else 0, format_func=pb_name)
    style = c2.selectbox("风格", ST_IDS, index=ST_IDS.index(s) if s in ST_IDS else 0, format_func=st_name)
    lang = c3.selectbox("语言", ["zh", "en"], index=0 if state.get("lang", "zh") == "zh" else 1)
    topic = st.text_input("选题（给编剧的一句话）", value=state.get("topic") or (state.get("content") or {}).get("text", "")[:200])
    from extensions.characters import rig as chr_rig
    casts = {"": "不用角色（旁白）", **chr_rig.cast_options()}
    cast_ids = list(casts)
    cur_cast = state.get("cast") or ""
    cast = st.selectbox("角色出演（双人 = 对话来讲；单人 = 一个角色出镜讲解；各自配音、对口型）", cast_ids,
                        index=cast_ids.index(cur_cast) if cur_cast in cast_ids else 0, format_func=casts.get)
    if PBS.get(genre, {}).get("needs_research"):
        st.caption("🔎 该剧本会在写分镜前自动联网查证，只用带出处的事实；查证结果在下方可查看。")
    with st.expander("🎙️ 配音与背景音乐", expanded=bool(state.get("voice") or state.get("rate") or state.get("bgm"))):
        v1, v2, v3 = st.columns([2, 1, 2])
        vopts = [""] + VOICES.get(lang, VOICES["zh"])
        cur_v = state.get("voice") or ""
        voice = v1.selectbox("音色", vopts if cur_v in vopts else vopts + [cur_v], format_func=lambda v: v and VOICE_NAMES.get(v, v) or "剧本默认",
                             index=(vopts if cur_v in vopts else vopts + [cur_v]).index(cur_v),
                             help="选了角色出演时，角色台词用角色自己的音色")
        pb_rate = PBS.get(genre, {}).get("speech", {}).get("rate", "+0%")
        rate_v = v2.slider("语速 %", -30, 40, int(str(state.get("rate") or pb_rate).replace("%", "") or 0), 5,
                           help=f"剧本默认 {pb_rate}")
        bgms = [""] + ["none"] + [str(p) for p in adapter.bgm_files()]
        cur_b = state.get("bgm") or ""
        bgm = v3.selectbox("背景音乐", bgms, index=bgms.index(cur_b) if cur_b in bgms else 0,
                           format_func=lambda b: "随机" if not b else ("不要背景音乐" if b == "none" else Path(b).name))
    out_sel, ckind, csize = carousel_panel.output_controls(state, "_meta")
    st.caption("产出和体裁改了之后先点“保存设置”，按钮会随之变化。")
    OUT = state.get("output") or "video"
    c1, c2 = st.columns(2)
    save_meta = c1.form_submit_button("保存设置", disabled=running)
    gen_label = {"video": "生成分镜", "carousel": "写图文稿", "both": "生成分镜 + 写图文稿"}[OUT]
    gen_sb = c2.form_submit_button(gen_label, type="primary", disabled=running)
    if save_meta or gen_sb:
        rate = f"{rate_v:+d}%"
        job.update(genre=genre, style=style, lang=lang, topic=topic, cast=cast, voice=voice or None,
                   rate=None if rate == pb_rate else rate, bgm=bgm or None,
                   output=out_sel, carousel_kind=ckind, carousel_size=csize)
        if gen_sb:
            job.start({"video": ["storyboard"], "carousel": ["carousel_write"],
                       "both": ["storyboard", "carousel_write"]}[out_sel])
        st.rerun()

src_f = job.dir / "input" / "source.json"
if src_f.exists():
    _src = json.loads(src_f.read_text(encoding="utf-8"))
    if _src.get("scenes"):
        with st.expander(f"🎞️ 原视频画面（{_src['duration']:.0f} 秒 · {len(_src['scenes'])} 个场景，分镜可用 source 工具直接剪用）"):
            st.dataframe([{"#": x["id"], "开始": x["start"], "结束": x["end"], "画面": x.get("desc", ""),
                           "质量": {"good": "好", "ok": "一般", "bad": "差"}.get(x.get("quality"), "")}
                          for x in _src["scenes"]], hide_index=True, width="stretch")
            for sh in _src.get("sheets", []):
                if Path(sh).exists():
                    st.image(sh, width="stretch")

res_f = job.dir / "research.json"
if res_f.exists() or job.needs_research():
    res = json.loads(res_f.read_text(encoding="utf-8")) if res_f.exists() else None
    with st.expander(f"🔎 联网查证结果（{len(res['facts'])} 条事实 · {len(res['sources'])} 个来源）" if res
                     else "🔎 联网查证结果（尚未查证）", expanded=False):
        if res:
            st.caption(f"查证日期 {res.get('checked_at', '')} · 分镜只会使用这些带出处的事实")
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
                     help="重新联网查证后，需要再点「重写分镜」才会用上新结果"):
            job.start(["research"])
            st.rerun()

# ---------------- 图文 ----------------
OUT = state.get("output") or "video"
if OUT in ("carousel", "both"):
    carousel_panel.show(job, running)
    if OUT == "carousel":
        st.stop()
    st.divider()

sb = job.storyboard
if not sb:
    st.stop()

# ---------------- 3. 分镜卡片 ----------------
st.subheader("③ 分镜")
tl = {t["id"]: t for t in job.timeline}
ver = int(Path(job.dir / "storyboard.json").stat().st_mtime)  # 分镜变化后刷新控件
c1, c2 = st.columns([3, 1])
sb_title = c1.text_input("标题", sb.get("title", ""), key=f"title_{ver}")
sb_cover = c2.text_input("封面字", sb.get("cover_text", ""), key=f"cover_{ver}")
_has_src = (state.get("content") or {}).get("kind") == "video" and (job.dir / "input" / "source.json").exists()
tools_all = sorted((set(available_tools()) - {"duo", "source"})
                   | set(usable_tools(PBS.get(sb.get("genre"), {}), state.get("cast"), _has_src)))
TOOL_OK = tool_status()


def tool_label(t: str) -> str:
    ok, why = TOOL_OK.get(t, (True, ""))
    return t if ok else f"{t}（本机不可用，会降级）"

cast_chars = {}
if state.get("cast"):
    from extensions.characters import rig as chr_rig
    cast_chars = {k: v.get("name", k) for k, v in chr_rig.load(state["cast"])["characters"].items()}
total = sum(t.get("duration", 0) for t in tl.values())
if total:
    st.caption(f"当前配音总长 {total:.1f}s · 剧本目标 {PBS.get(sb.get('genre'), {}).get('duration', {})}")

edits, actions = [], {}
for i, seg in enumerate(sb["segments"]):
    t = tl.get(seg["id"], {})
    vis = t.get("visual") or {}
    with st.container(border=True):
        left, right = st.columns([1, 3])
        with left:
            if vis.get("first_frame") and Path(vis["first_frame"]).exists():
                st.image(vis["first_frame"], width='stretch')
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
            with st.expander("visual_spec（JSON）"):
                spec_txt = st.text_area("spec", json.dumps(seg.get("visual_spec", {}), ensure_ascii=False, indent=1),
                                        key=f"spec_{seg['id']}_{ver}", height=160, label_visibility="collapsed")
            if vis.get("errors"):
                st.caption("⚠️ " + "；".join(vis["errors"]))
            b1, b2, b3, _ = st.columns([1, 1, 1, 3])
            if b1.button("单镜重做", key=f"redo_{seg['id']}_{ver}", disabled=running,
                         help="只重新配音 + 重渲这一镜画面；成片要再点下方「出片」才会更新（其他镜头走缓存，很快）"):
                actions = {"redo": i}
            if b2.button("删除", key=f"del_{seg['id']}_{ver}", disabled=running or len(sb["segments"]) <= 3):
                actions = {"delete": i}
            if b3.button("复制", key=f"dup_{seg['id']}_{ver}", disabled=running):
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


st.divider()
o1, o2 = st.columns([3, 1])
qa_on = o1.toggle("出片时自检（关键帧看图自动修 + 成片回听/抽帧质检，约多 1–3 分钟）", value=state.get("qa", True), key="qa_on")
QUALITY = {"draft": "草稿（快）", "standard": "标准", "high": "高清（慢）"}
quality = o2.selectbox("画质", list(QUALITY), index=list(QUALITY).index(state.get("quality") or "standard"),
                       format_func=QUALITY.get, key="quality_sel")
if any((t.get("visual") or {}) for t in tl.values()) and state.get("final") and         Path(job.dir / "storyboard.json").stat().st_mtime > Path(state["final"]).stat().st_mtime:
    st.info("分镜在上次出片之后改过，点「出片」更新成片（没改的镜头走缓存）。")
c1, c2, c3, c4 = st.columns(4)
if c1.button("💾 保存修改", disabled=running):
    job.save_storyboard(collect())
    st.success("已保存")
    st.rerun()
if c2.button("🖼️ 配音 + 关键帧预览", disabled=running):
    job.save_storyboard(collect())
    job.start(["audio", "visuals"])
    st.rerun()
if c3.button("🎞️ 出片", type="primary", disabled=running):
    job.save_storyboard(collect())
    if state.get("source") == "radar" and state.get("review") == "pending":
        from extensions.radar import draft as _rd
        _rd.approve(job.id, quality=quality)
    else:
        job.update(qa=qa_on, quality=quality)
        job.start(["audio", "visuals"] + (["qa_keyframes"] if qa_on else []) + ["compose"] + (["qa_final"] if qa_on else [])
                  + ["publish"], quality=quality)
    st.rerun()
if c4.button("🔁 重写分镜", disabled=running):
    job.start(["storyboard"])
    st.rerun()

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

# ---------------- 4. 成片 ----------------
final = state.get("final")
if final and Path(final).exists():
    st.subheader("④ 成片")
    rep_f = job.dir / "report.json"
    rep = json.loads(rep_f.read_text(encoding="utf-8")) if rep_f.exists() else {}
    c1, c2 = st.columns([1, 1])
    with c1:
        st.video(final)
    with c2:
        if rep:
            sp, ld = rep.get("spec", {}), rep.get("loudness", {})
            st.markdown(f"**{rep.get('title', '')}**  \n风格：{st_name(rep.get('style', ''))}  \n"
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
        st.caption("想换风格：在上方②改“风格”并点“保存设置”，再点“出片”——配音会复用，只重渲画面。")
        with st.form("fav"):
            rating = st.slider("评分", 1, 5, 5)
            note = st.text_input("备注（为什么满意）")
            if st.form_submit_button("⭐ 标记满意，存入案例库"):
                p = library.save(job.id, job.storyboard, note=note, rating=rating)
                st.success(f"已存入 {p.relative_to(settings.ROOT)}")
    qa_md = job.dir / "qa" / "report.md"
    if qa_md.exists():
        with st.expander("质检报告", expanded=not (rep.get("qa") or {}).get("pass", True)):
            st.markdown(qa_md.read_text(encoding="utf-8"))
            if st.button("重新质检", disabled=running):
                job.start(["qa_final"])
                st.rerun()
    hist = state.get("history", [])
    if len(hist) > 1:
        with st.expander(f"出片历史（{len(hist)}）"):
            for h in reversed(hist):
                st.caption(f"{h['at']} · {st_name(h['style'])}")

    # ---------------- 5. 发布草稿 ----------------
    st.subheader("⑤ 各平台发布草稿")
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
        st.caption(f"文件夹：`{job.dir / 'publish'}`（发布草稿.md 里是全部文案）· 规则可在 extensions/publish/platforms.yaml 修改")
        tabs = st.tabs([d["name"] for d in pub["platforms"]])
        for tab, d in zip(tabs, pub["platforms"]):
            with tab:
                c1, c2 = st.columns([3, 2])
                with c1:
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
                with c2:
                    for ratio, path in (d.get("covers") or {}).items():
                        if Path(path).exists():
                            st.image(path, caption=f"封面 {ratio.replace('x', ':')}", width="stretch")
                            with open(path, "rb") as fh:
                                st.download_button(f"下载封面 {ratio.replace('x', ':')}", fh, file_name=Path(path).name,
                                                   mime="image/png", key=f"dl_{d['id']}_{ratio}")
        subs = pub.get("subtitles") or {}
        if subs:
            cols = st.columns(len(subs) + 2)
            for col, (lang, path) in zip(cols, subs.items()):
                if Path(path).exists():
                    with open(path, "rb") as fh:
                        col.download_button(f"字幕 {lang}.srt", fh, file_name=f"{job.id}_{lang}.srt", key=f"srt_{lang}")
