"""系统设置：本机工具状态、功能开关（写 .env）、各平台发布规则（platforms.yaml）、角色组预览。"""
from __future__ import annotations

import os
from pathlib import Path

import streamlit as st
import yaml

from extensions import adapter, settings
from extensions.characters import rig
from extensions.publish import CFG_FILE, RATIOS
from extensions.ui.common import VOICE_NAMES, tool_status
from extensions.visuals.base import available_tools

st.title("⚙️ 系统设置")
tab_status, tab_switch, tab_pub, tab_cast = st.tabs(["本机状态", "功能开关", "发布平台", "角色组"])


def _try(fn):
    try:
        v = fn()
        return (True, str(v)) if v else (False, "未找到")
    except Exception as e:
        return False, str(e)[:120]


TOOL_DESC = {
    "motion": "动效卡片（HyperFrames）", "stock": "实拍素材（Pexels/Pixabay）+ 对题检查", "ai_image": "AI 生图（Codex / ComfyUI）",
    "webpage": "网页截图/滚动", "chart": "数据图表", "code": "代码讲解", "diagram": "流程/结构图（SeeCode）",
    "machine": "交互结构动画（Anatomy）", "math": "数学/原理动画（Manim）", "scene3d": "3D 场景（three.js）",
    "duo": "双人角色对话", "solo": "单人角色全身", "clip": "视频片段", "source": "上传视频的片段 / 截图（任务输入是视频时）",
}


@st.cache_data(ttl=60, show_spinner="检测本机组件…")
def _components() -> list[dict]:
    rows = []
    for name, fn, need in [
        ("ffmpeg", settings.ffmpeg, "必需"), ("Codex CLI", settings.codex_bin, "必需"),
        ("HyperFrames", settings.hyperframes_bin, "必需"), ("Chrome headless", settings.chrome_bin, "webpage/封面/3D"),
        ("LaTeX（原生公式）", settings.latex_dir, "可选：无则用 matplotlib 排版"),
        ("SeeCode", settings.seecode_script, "diagram"), ("Anatomy", settings.anatomy_dir, "machine"),
    ]:
        ok, info = _try(fn)
        rows.append({"组件": name, "状态": "✅" if ok else "❌", "用途": need, "路径/说明": info})
    prov = adapter.stock_providers()
    rows.append({"组件": "素材 key", "状态": "✅" if prov else "❌", "用途": "stock",
                 "路径/说明": "、".join(prov) or "config.toml [app] 未填 pexels_api_keys / pixabay_api_keys"})
    from extensions.visuals.ai_image import available, base_url
    rows.append({"组件": "ComfyUI", "状态": "✅" if available() else "❌", "用途": "ai_image",
                 "路径/说明": base_url()})
    from extensions.visuals.ai_image import codex_ready
    ok_c, why_c = codex_ready()
    rows.append({"组件": "Codex 生图", "状态": "✅" if ok_c else "❌", "用途": "ai_image",
                 "路径/说明": why_c or "image_generation 已开启"})
    asr = settings.env("QA_ASR_MODEL") or "small"
    rows.append({"组件": "faster-whisper", "状态": "✅", "用途": "视频转写 / 成片质检",
                 "路径/说明": f"{asr}（{settings.env('QA_ASR_DEVICE') or 'cpu'}）"})
    return rows


with tab_status:
    if st.button("重新检测", key="recheck"):
        tool_status.clear()
        _components.clear()
        st.rerun()
    st.subheader("基础组件")
    rows = _components()
    st.dataframe(rows, hide_index=True, width="stretch")

    st.subheader("画面工具")
    stt = tool_status()
    st.dataframe([{"工具": t, "说明": TOOL_DESC.get(t, ""), "可用": "✅" if stt.get(t, (True, ""))[0] else "❌",
                   "原因 / 降级": stt.get(t, (True, ""))[1]} for t in available_tools()],
                 hide_index=True, width="stretch")
    st.caption("不可用的工具不会提供给大模型写分镜；手动选到时会按降级链换成其他工具。")

with tab_switch:
    st.caption(f"写入 {settings.ROOT / '.env'}（已被 git 忽略）。路径类设置（ffmpeg / Codex / LaTeX 等）建议改完重启 start.bat。")

    def _flag(key: str, default: bool = True) -> bool:
        v = (settings.env(key) or "").strip().lower()
        return default if not v else v not in ("0", "false", "no", "off")

    from extensions.llm import codex as _cx
    with st.form("codex_form"):
        st.markdown("**Codex（大模型）**")
        st.caption(f"当前生效：{_cx.describe()}")
        ms = _cx.models()
        slugs = [m["slug"] for m in ms]
        cur_m = settings.env("CODEX_MODEL") or ""
        opts = [""] + slugs + ([cur_m] if cur_m and cur_m not in slugs else [])
        dm = _cx.default_model()
        k1, k2, k3 = st.columns([2, 1, 1])
        model = k1.selectbox("模型", opts, index=opts.index(cur_m),
                             format_func=lambda x: f"跟随 Codex 默认（{dm or '未设置'}）" if not x else x)
        info = next((m for m in ms if m["slug"] == (model or dm)), None)
        levels = (info or {}).get("efforts") or _cx.EFFORTS
        lv_opts = [""] + levels

        def _lv(key, dflt):
            v = settings.env(key) or ""
            return lv_opts.index(v) if v in lv_opts else 0
        light = k2.selectbox("轻任务推理强度", lv_opts, index=_lv("CODEX_EFFORT_LIGHT", "low"),
                             format_func=lambda x: x or "默认（low）",
                             help="分类、各平台文案、字幕翻译、关键帧看图自检、成片质检、素材对题检查")
        heavy = k3.selectbox("重任务推理强度", lv_opts, index=_lv("CODEX_EFFORT_HEAVY", "medium"),
                             format_func=lambda x: x or "默认（medium）",
                             help="联网查证、写分镜、Manim / 3D / Anatomy 动画脚本")
        fast = st.toggle("快速模式（service_tier=priority）" + (f"：{info['fast']}" if info and info.get("fast") else ""),
                         (settings.env("CODEX_FAST") or "").strip().lower() in ("1", "true", "yes", "on"),
                         disabled=bool(info) and not info.get("fast"))
        st.caption("强度越高越慢、越费额度；调高后各步骤的超时会自动放宽（high ×1.5、xhigh ×2、max/ultra ×3）。"
                   "改动下一次调用即生效，不用重启。已生成的分镜/文案有缓存，要「重写」才会用新设置。")
        if st.form_submit_button("保存 Codex 设置", type="primary"):
            new = {"CODEX_MODEL": model, "CODEX_EFFORT_LIGHT": light, "CODEX_EFFORT_HEAVY": heavy,
                   "CODEX_FAST": "1" if fast else "0"}
            changed = [k for k, v in new.items() if (os.environ.get(k) or "") != v]
            for k in changed:
                settings.set_env(k, new[k])
            st.toast(f"已保存：{', '.join(changed)}" if changed else "没有改动")
            if changed:
                st.rerun()

    with st.form("switches"):
        stock_check = st.toggle("stock 素材对题检查（Codex 看图挑候选，都不对题时改画示意图）", _flag("STOCK_CHECK"))
        c1, c2 = st.columns(2)
        asr_model = c1.selectbox("质检 / 转写语音识别模型", ["small", "medium", "large-v3"],
                                 index=["small", "medium", "large-v3"].index(settings.env("QA_ASR_MODEL") or "small")
                                 if (settings.env("QA_ASR_MODEL") or "small") in ["small", "medium", "large-v3"] else 0,
                                 help="small 约 460 MB；large-v3 约 3 GB，首次使用会下载")
        asr_dev = c2.selectbox("识别设备", ["cpu", "cuda"],
                               index=1 if settings.env("QA_ASR_DEVICE") == "cuda" else 0)
        AIB = {"auto": "自动（ComfyUI 在运行就用它，否则 Codex 生图）", "codex": "只用 Codex 生图（耗额度，约 1 分钟一张）",
               "comfyui": "只用本地 ComfyUI", "off": "关闭 AI 生图"}
        cur_b = settings.env("AI_IMAGE_BACKEND") or "auto"
        ai_b = st.selectbox("AI 生图（ai_image）", list(AIB), index=list(AIB).index(cur_b) if cur_b in AIB else 0,
                            format_func=AIB.get)
        comfy = st.text_input("ComfyUI 地址（ai_image）", settings.env("COMFYUI_URL") or "http://127.0.0.1:8188")
        latex = st.text_input("LaTeX bin 目录（留空 = vendor/TinyTeX 或 matplotlib 排版）", settings.env("LATEX_DIR"))
        rss = st.text_input("RSSHub 实例（逗号分隔，留空用 feeds.yaml 社区列表）", settings.env("RSSHUB_BASE"))
        c3, c4, c5 = st.columns(3)
        manim_t = c3.number_input("Manim 超时（秒）", 60, 3600, int(settings.env("MANIM_TIMEOUT") or 600), 60)
        anat_t = c4.number_input("Anatomy 构建超时（秒）", 300, 7200, int(settings.env("ANATOMY_TIMEOUT") or 2700), 300)
        codex_bin = c5.text_input("Codex 路径（留空自动找）", settings.env("CODEX_BIN"))
        if st.form_submit_button("保存", type="primary"):
            if asr_model == "large-v3" and settings.env("QA_ASR_MODEL") != "large-v3":
                st.warning("large-v3 首次运行会下载约 3 GB 模型。")
            new = {"AI_IMAGE_BACKEND": ai_b, "STOCK_CHECK": "1" if stock_check else "0", "QA_ASR_MODEL": asr_model, "QA_ASR_DEVICE": asr_dev,
                   "COMFYUI_URL": comfy.strip(), "LATEX_DIR": latex.strip(), "RSSHUB_BASE": rss.strip(),
                   "MANIM_TIMEOUT": str(manim_t), "ANATOMY_TIMEOUT": str(anat_t), "CODEX_BIN": codex_bin.strip()}
            changed = [k for k, v in new.items() if (os.environ.get(k) or "") != v]
            for k in changed:
                settings.set_env(k, new[k])
            tool_status.clear()
            st.success(f"已保存：{', '.join(changed)}" if changed else "没有改动")
    st.caption("素材 key（Pexels / Pixabay / Coverr）在原版界面的基础设置里填，保存在 config.toml。")

with tab_pub:
    raw = CFG_FILE.read_text(encoding="utf-8")
    cfg = yaml.safe_load(raw)
    header = "\n".join(l for l in raw.splitlines()[:raw.splitlines().index("platforms:")] if l.startswith("#")) + "\n\n"
    mode = st.radio("编辑方式", ["表单", "YAML 原文"], horizontal=True, label_visibility="collapsed")
    if mode == "表单":
        with st.form("platforms"):
            new_p = {}
            for pid, p in cfg["platforms"].items():
                with st.expander(f"{p.get('name', pid)}（{pid}）" + ("" if p.get("enabled", True) else " · 已停用")):
                    c = st.columns([1, 1, 1, 1, 2])
                    en = c[0].toggle("启用", p.get("enabled", True), key=f"en_{pid}")
                    lang = c[1].selectbox("文案语言", ["zh", "en"], index=0 if p.get("lang", "zh") == "zh" else 1,
                                          key=f"lg_{pid}")
                    tmax = c[2].number_input("标题上限（0 = 无标题）", 0, 200, int(p.get("title_max", 30)), key=f"tm_{pid}")
                    dmax = c[3].number_input("描述上限", 20, 5000, int(p.get("description_max", 300)), key=f"dm_{pid}")
                    tags = c[4].slider("话题数", 0, 20, tuple(p.get("tags", [3, 5])), key=f"tg_{pid}")
                    covers = st.multiselect("封面比例", list(RATIOS), p.get("covers", []), key=f"cv_{pid}")
                    guide = st.text_area("写法要求（给 Codex）", p.get("guide", ""), height=110, key=f"gd_{pid}")
                    new_p[pid] = {**p, "enabled": en, "lang": lang, "title_max": int(tmax),
                                  "description_max": int(dmax), "tags": list(tags), "covers": covers,
                                  "guide": guide.strip()}
            subs = st.multiselect("导出字幕（SRT）", ["zh", "en"], (cfg.get("settings") or {}).get("subtitles", ["zh"]))
            if st.form_submit_button("保存平台规则", type="primary"):
                out = {**cfg, "platforms": new_p, "settings": {**(cfg.get("settings") or {}), "subtitles": subs}}
                CFG_FILE.write_text(header + yaml.safe_dump(out, allow_unicode=True, sort_keys=False, width=100),
                                    encoding="utf-8")
                st.success("已保存。下次「整理发布草稿」时生效（规则变了的平台会重新生成文案）。")
    else:
        txt = st.text_area("platforms.yaml", raw, height=520)
        if st.button("保存 YAML", type="primary"):
            try:
                y = yaml.safe_load(txt)
                assert isinstance(y, dict) and isinstance(y.get("platforms"), dict), "缺少 platforms"
            except Exception as e:
                st.error(f"YAML 有误：{e}")
            else:
                CFG_FILE.write_text(txt, encoding="utf-8")
                st.success("已保存")

with tab_cast:
    casts = rig.list_casts()
    if not casts:
        st.info(f"还没有角色组。在 {rig.CASTS} 下新建 <id>/cast.yaml + 合照即可。")
    for c in casts:
        full = rig.load(c["id"])
        d = rig.CASTS / c["id"]
        st.subheader(f"{c['name']}（{c['id']}）")
        st.caption(full.get("description", ""))
        a, b = st.columns(2)
        if (d / full.get("image", "roles.jpg")).exists():
            a.image(str(d / full.get("image", "roles.jpg")), caption="合照（头部图层来源）", width="stretch")
        prev = d / "pose-library" / "preview.png"
        if prev.exists():
            b.image(str(prev), caption="姿势库", width="stretch")
        st.dataframe([{"角色": v.get("name", k), "id": k, "性格": v.get("persona", ""),
                       "中文音色": VOICE_NAMES.get(v.get("voice"), v.get("voice", "")),
                       "英文音色": VOICE_NAMES.get(v.get("voice_en"), v.get("voice_en", "")),
                       "姿势": "、".join(rig.pose_names(c["id"], k)) if rig.has_poses(c["id"]) else "—"}
                      for k, v in full["characters"].items()], hide_index=True, width="stretch")
        st.caption(f"配置：{d / 'cast.yaml'} · 改坐标后删除 {rig.CACHE / c['id']} 让图层重建")
