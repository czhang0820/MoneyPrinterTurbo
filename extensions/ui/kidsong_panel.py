"""儿歌动画的界面：03 创作（上传音频 + 歌词 → 音频处理结果、导演方案、修改意见）、04 制作（各段动画、单段重做、成片）。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions.kidsong import director, jobrun, sprite
from extensions.studio import pool, stages
from extensions.ui.common import go, job_title

ANIMAL_CN = {"kid": "小朋友", "person": "人物", "duck": "鸭子", "fish": "鱼", "frog": "青蛙", "bird": "小鸟", "butterfly": "蝴蝶",
             "bunny": "兔子", "cat": "猫", "dog": "狗", "bear": "熊", "sheep": "羊", "pig": "猪"}


# ---------------- 新建 ----------------
def new_form() -> None:
    st.caption("上传一首英文儿歌的音频（可以带杂音、前后有多余内容），系统会自动裁出歌曲部分、分离人声和伴奏、降噪、对齐歌词，"
               "再由导演按歌词设计卡通场景和角色，逐段生成动画，配卡拉OK歌词出片。")
    f = st.file_uploader("歌曲音频（mp3 / wav / m4a / 视频文件也可以）", type=["mp3", "wav", "m4a", "flac", "ogg", "mp4", "mov", "webm"],
                         key="kid_audio")
    title = st.text_input("歌名", placeholder="Row, Row, Row Your Boat", key="kid_title")
    lyrics = st.text_area("歌词（强烈建议填写：用来识别哪段是歌、校正歌词拼写；一行一句）", height=160, key="kid_lyrics",
                          placeholder="Row, row, row your boat,\nGently down the stream.\nMerrily, merrily, merrily, merrily,\nLife is but a dream.")
    b1, b2, _ = st.columns([1, 1.4, 3])
    go_create = b1.button("开始创作", type="primary", key="kid_go")
    go_auto = b2.button("⚡ 一键全自动", key="kid_auto", help="处理音频 → 导演方案 → 生成动画 → 合成，一路做到「待发布」")
    if go_create or go_auto:
        if f is None:
            st.warning("请上传歌曲音频")
            st.stop()
        p = pool.save_upload(f.name, f.getbuffer())
        from extensions.job import Job
        nj = Job.create({"kind": "kidsong", "path": str(p), "title": title.strip(), "lyrics": lyrics.strip()})
        nj.update(output="kidsong", size=[director.W, director.H], stage="create", title=title.strip(), lang="en")
        if go_auto:
            stages.start_full_auto(nj)
        else:
            nj.start(stages.write_steps("kidsong"))
        st.session_state["task_id"] = nj.id
        st.rerun()


# ---------------- 03 创作 ----------------
def _audio_box(job, running: bool) -> None:
    s = jobrun.song(job)
    inp = job.state.get("input") or {}
    with st.expander("🎧 音频处理结果（裁剪 / 人声分离 / 降噪 / 歌词对齐）", expanded=not jobrun.plan(job)):
        if not s:
            st.info("音频处理中…" if running else "还没有处理音频。")
        else:
            r0, r1 = s["region"]
            st.markdown(f"原音频 **{s['source_duration']:.1f}s** → 保留 **{r0:.1f}–{r1:.1f}s**（{s['duration']:.1f}s）· "
                        f"速度约 {s['tempo']:.0f} BPM · 识别到 {len(s['lines'])} 行歌词")
            c1, c2 = st.columns(2)
            c1.caption("处理后的歌曲（成片用这个）")
            c1.audio(s["files"]["mix"])
            c2.caption("分离出的人声（降噪后）")
            c2.audio(s["files"]["vocals"])
            st.dataframe([{"开始": round(l["start"], 1), "结束": round(l["end"], 1), "歌词": l["text"]} for l in s["lines"]],
                         hide_index=True, width="stretch", height=min(320, 38 + 35 * len(s["lines"])))
        with st.form("kid_audio_form"):
            st.caption("裁得不对 / 歌词识别不准时：改下面的设置后重新处理（人声分离有缓存，约 1 分钟）。")
            c1, c2, c3 = st.columns([1, 1, 2])
            auto = c3.toggle("自动找歌曲区间", value=not inp.get("trim"))
            t0 = c1.number_input("从（秒，原音频）", 0.0, value=float((inp.get("trim") or (s or {}).get("region") or [0, 0])[0]), step=0.5)
            t1 = c2.number_input("到（秒）", 0.0, value=float((inp.get("trim") or (s or {}).get("region") or [0, 0])[1]), step=0.5)
            title = st.text_input("歌名", value=inp.get("title", ""))
            lyrics = st.text_area("歌词", value=inp.get("lyrics", ""), height=140)
            if st.form_submit_button("🔁 重新处理音频", disabled=running):
                new = dict(inp, title=title.strip(), lyrics=lyrics.strip(), trim=None if auto or t1 <= t0 else [t0, t1])
                job.update(input=new, title=title.strip() or job.state.get("title", ""))
                job.start(["kid_audio"] + (["kid_plan"] if not jobrun.plan(job) else []))
                st.rerun()


MODE_CN = {"cycle": "每词走一遍", "alternate": "每词换一个", "hold": "保持", "hit": "末词切换"}
EFF_CN = {"none": "", "bubble": "梦泡泡", "notes": "音符", "hearts": "爱心", "sparkles": "闪光", "stars": "星星", "splash": "水花"}
KIND_CN = {"kid": "小朋友", "person": "人物", "other": "角色", "prop": "道具"}


def _sprite_plan_view(job, s: dict, p: dict, running: bool) -> None:
    st.dataframe([{"角色": k, "类型": KIND_CN.get(c["kind"], c["kind"]), "外观": c.get("look") or "（定妆图决定）", "说明": c["desc"]}
                  for k, c in p["cast"].items()], hide_index=True, width="stretch")
    with st.expander(f"🖼️ 动作图（{len(p['sheets'])} 张，每张 4 个姿势）与场景（{len(p['sets'])} 个）"):
        for sid, sh in p["sheets"].items():
            st.markdown(f"**{sid}** · {'、'.join(sh['who'])} · {sh['setup']}  \n"
                        + "  \n".join(f"{'①②③④'[k]} {x}" for k, x in enumerate(sh["poses"])))
        for k, v in p["sets"].items():
            st.markdown(f"**场景 {k}**（{'水面' if v['surface'] == 'water' else '地面'}）：{v['desc']}" + (f"；前景：{v['fg']}" if v.get("fg") else ""))
    lines = s["lines"]
    for i, sec in enumerate(p["sections"]):
        rows = []
        for b in sec["beats"]:
            ly = "（前奏 / 间奏）" if b["line"] < 0 else lines[b["line"]]["text"]
            rows.append(f"- {ly} → **{b['sheet']}** {MODE_CN.get(b['mode'], b['mode'])} "
                        f"{''.join('①②③④'[x] for x in b['poses'])}" + (f" + {EFF_CN[b['effect']]}" if EFF_CN.get(b.get('effect')) else ""))
        st.markdown(f"**第 {i + 1} 段** · {sec['start']:.1f}–{sec['end']:.1f}s · 场景 {sec['set']} · {sec['shot']} · {sec['camera']}"
                    + (" · 翻转" if sec.get("flip") else "") + f"  \n{sec['scene']} {sec['action']}  \n" + "\n".join(rows))
    c1, _ = st.columns([1.2, 4])
    if c1.button("🔁 重写方案", disabled=running, help="让 Codex 重新设计（当前方案可撤销）"):
        vd = jobrun.work(job) / "versions"
        vd.mkdir(parents=True, exist_ok=True)
        from datetime import datetime
        (vd / f"plan_{datetime.now():%Y%m%d-%H%M%S}.json").write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
        job.start(["kid_plan"], force=True)
        st.rerun()


def _assets_view(job, p: dict, running: bool) -> None:
    try:
        a = sprite.cached_assets(p, jobrun.work(job))
    except FileNotFoundError:
        a = None
    if not a:
        st.caption("素材（定妆图、动作图、背景）还没生成，点「重新制作」开始。")
        return
    with st.expander("🖼️ 素材：定妆图 · 动作图 · 背景", expanded=False):
        st.image(str(a["master"]), caption="定妆图（所有动作图都以它为参考）")
        for sid, d in a["sheets"].items():
            qa = json.loads((d / "qa.json").read_text(encoding="utf-8")) if (d / "qa.json").exists() else {}
            c1, c2 = st.columns([2, 1])
            c1.image(str(d / "img.png"), caption=f"动作图 {sid}")
            c2.markdown(f"**{sid}**  \n" + ("✅ 自查通过" if not qa.get("problems") else "⚠️ " + "；".join(qa["problems"])[:300]))
            if c2.button("🔁 重画这张", key=f"kid_sheet_{sid}", disabled=running,
                         help="重新生成这张动作图，然后重新合成用到它的段落和成片"):
                job.start([f"kid_sheet:{sid}", "kid_scenes", "kid_compose"], quality=job.state.get("quality") or "standard")
                st.rerun()
        cols = st.columns(max(1, len(a["bgs"])))
        for c, (k, bg) in zip(cols, a["bgs"].items()):
            c.image(str(bg), caption=f"场景 {k}")


def _cast_view(p: dict) -> None:
    rows = []
    for cid, c in p["cast"].items():
        look = "、".join(f"{k}={v}" for k, v in c.items() if k not in ("type", "desc"))
        rows.append({"角色": cid, "类型": ANIMAL_CN.get(c["type"], c["type"]) + (f"·{c['role']}" if c.get("role") else ""), "说明": c.get("desc", ""), "外观": look})
    st.dataframe(rows, hide_index=True, width="stretch")


def _code_plan_form(job, s: dict, p: dict, running: bool) -> None:
    """代码动画模式：逐段可改画面 / 动作。"""
    with st.form("kid_plan_form"):
        secs = []
        for i, sec in enumerate(p["sections"]):
            lines = [l["text"] for l in s["lines"] if sec["start"] <= l["start"] < sec["end"]]
            st.markdown(f"**第 {i + 1} 段** · {sec['start']:.1f}–{sec['end']:.1f}s · 出场：{'、'.join(sec.get('actors') or [])}  \n"
                        f"<span style='color:#888'>{' / '.join(lines) or '（前奏 / 间奏）'}</span>", unsafe_allow_html=True)
            c1, c2 = st.columns(2)
            scene = c1.text_area("画面", sec["scene"], key=f"ks_scene{i}", height=110)
            action = c2.text_area("动作", sec["action"], key=f"ks_act{i}", height=110)
            secs.append(dict(sec, scene=scene, action=action))
        c1, c2, _ = st.columns([1, 1.2, 3])
        if c1.form_submit_button("💾 保存修改", disabled=running):
            director.save_plan(jobrun.work(job), dict(p, sections=secs), s)
            st.toast("已保存")
            st.rerun()
        if c2.form_submit_button("🔁 重写方案", disabled=running, help="让 Codex 重新设计（当前方案可撤销）"):
            director.save_plan(jobrun.work(job), dict(p, sections=secs), s)
            vd = jobrun.work(job) / "versions"
            vd.mkdir(parents=True, exist_ok=True)
            from datetime import datetime
            (vd / f"plan_{datetime.now():%Y%m%d-%H%M%S}.json").write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
            job.start(["kid_plan"], force=True)
            st.rerun()


def editor(job, running: bool) -> None:
    _audio_box(job, running)
    s, p = jobrun.song(job), jobrun.plan(job)
    if not p:
        if s and not running and st.button("🎬 生成导演方案", type="primary"):
            job.start(["kid_plan"])
            st.rerun()
        st.stop()

    st.subheader("💬 修改意见")
    with st.form("kid_revise", clear_on_submit=True):
        fb = st.text_area("用大白话说想怎么改（整体或某一段），Codex 会在当前方案上改，没提到的段落保持不变（可直接复用已生成的动画）",
                          height=80, placeholder="例：再加一个小女孩；第 3 段改成晚上，天上有星星；鸭子换成青蛙")
        if st.form_submit_button("✨ 按意见修改", type="primary", disabled=running) and fb.strip():
            job.start(["kid_revise"], feedback=fb)
            st.rerun()
    vs = sorted((jobrun.work(job) / "versions").glob("plan_*.json")) if (jobrun.work(job) / "versions").exists() else []
    u1, u2 = st.columns([3, 1])
    if p.get("feedback"):
        u1.caption("最近的修改意见：" + " ｜ ".join(x[:30] for x in p["feedback"][-3:][::-1]))
    if vs and u2.button("↶ 撤销上次修改", disabled=running):
        director.undo(jobrun.work(job))
        st.rerun()

    st.subheader(f"🎬 导演方案 · {p['title']}")
    st.markdown(f"**世界观**：{p['world']}")
    sprite_mode = p.get("mode") == "sprite"
    if sprite_mode:
        _sprite_plan_view(job, s, p, running)
    else:
        _cast_view(p)
        _code_plan_form(job, s, p, running)

    st.divider()
    QUALITY = {"draft": "草稿（快）", "standard": "标准", "high": "高清（慢）"}
    c1, c2, c3 = st.columns([2, 1.2, 1])
    state = job.state
    quality = c2.selectbox("画质", list(QUALITY), index=list(QUALITY).index(state.get("quality") or "standard"),
                           format_func=QUALITY.get, key="q_kid")
    with c1:
        st.markdown(f"**{job_title(state)[:40]}**")
        if sprite_mode:
            st.caption(f"定稿后先生成定妆图、{len(p['sheets'])} 张动作图和 {len(p['sets'])} 张背景（Codex 生图并自查，约 3–5 分钟），"
                       f"再逐段合成（{len(p['sections'])} 段并行，约 1–2 分钟）出片。")
        else:
            st.caption(f"定稿后逐段生成动画（{len(p['sections'])} 段，每段 Codex 写动画 + 自检，约 3–6 分钟/段，3 段并行）并合成成片。")
        if st.button("✅ 定稿 · 进入制作 →", type="primary", disabled=running, width="stretch", key="kid_final"):
            job.update(quality=quality)
            stages.start_produce(job, quality=quality)
            go("produce", job.id)
    with c3:
        st.write("")
        if st.button("🗑️ 放弃（归档）", disabled=running, key="kid_arch"):
            stages.set_stage(job, "archived")
            st.rerun()


# ---------------- 04 制作 ----------------
def produce_view(job, running: bool) -> None:
    state = job.state
    s, p = jobrun.song(job), jobrun.plan(job)
    final = state.get("final")
    if final and Path(final).exists():
        st.subheader("成片")
        c1, c2 = st.columns([1, 1.4])
        c1.video(final)
        rep_f = job.dir / "report.json"
        rep = json.loads(rep_f.read_text(encoding="utf-8")) if rep_f.exists() else {}
        if rep:
            sp, ld = rep.get("spec", {}), rep.get("loudness", {})
            c2.markdown(f"**{rep.get('title', '')}**  \n时长 {sp.get('duration')}s · {sp.get('width')}×{sp.get('height')} · "
                        f"{sp.get('size_mb')} MB  \n响度 {ld.get('final_lufs', ld.get('measured_lufs'))} LUFS · "
                        f"规格检查 {'✅' if sp.get('pass') else '❌'}")
        with open(final, "rb") as fh:
            c2.download_button("下载 MP4", fh, file_name=f"{job.id}.mp4", mime="video/mp4")
        if p and (jobrun.work(job) / "plan.json").stat().st_mtime > Path(final).stat().st_mtime:
            c2.info("方案在上次出片之后改过，点「重新制作」更新（没改的段落走缓存）。")
    if not (s and p):
        st.warning("还没有导演方案：回 03 创作。")
        return
    if p.get("mode") == "sprite":
        _assets_view(job, p, running)
    st.subheader("各段动画")
    secs = jobrun.sections(job)
    for i, (sec, r) in enumerate(zip(p["sections"], secs)):
        with st.container(border=True):
            c1, c2 = st.columns([1, 2.2])
            with c1:
                if r["video"]:
                    st.video(str(r["video"]))
                elif r["preview"]:
                    st.image(str(r["preview"]))
                else:
                    st.caption("（未生成）")
            with c2:
                st.markdown(f"**第 {i + 1} 段** · {sec['start']:.1f}–{sec['end']:.1f}s"
                            + (" · ⚠️ 有布局小问题" if r["warning"] else "") + (" · ❌ 失败" if r["failed"] else ""))
                st.caption(f"画面：{sec['scene']}")
                st.caption(f"动作：{sec['action']}")
                if r["failed"]:
                    st.code(r["failed"][-600:])
                if st.button("🔁 重做这段", key=f"kid_redo{i}", disabled=running,
                             help=("重新合成这段（要换画面请在 03 创作提修改意见，或在素材里重画动作图）" if p.get("mode") == "sprite"
                                   else "让 Codex 重新写这段动画（其他段不动），然后重新合成")):
                    job.start([f"kid_section:{i}", "kid_compose"], quality=state.get("quality") or "standard")
                    st.rerun()
