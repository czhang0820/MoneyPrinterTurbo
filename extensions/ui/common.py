"""界面公共工具：任务选择、状态轮询。"""
from __future__ import annotations

import streamlit as st

from extensions.job import Job, is_running


def job_label(j: dict) -> str:
    t = j.get("title") or j.get("topic") or (j.get("input") or {}).get("text") or \
        (j.get("input") or {}).get("url") or (j.get("input") or {}).get("path") or ""
    return f"{j.get('task_id')} · {str(t)[:24]} · {j.get('status', '')}"


def status_panel(job: Job, key: str = "status") -> None:
    """后台任务状态；状态变化时整页刷新。"""

    @st.fragment(run_every=2)
    def _panel():
        stt = job.state
        status = stt.get("status", "")
        prev = st.session_state.get(f"_{key}_{job.id}")
        running = status == "running" and is_running(job.id)
        if status == "running" and not is_running(job.id):
            status = "interrupted"
        if running:
            p = float(stt.get("progress") or 0)
            st.progress(max(0.02, p), text=f"⏳ 正在{stt.get('step', '')}…" + (f" {int(p * 100)}%" if p else ""))
        elif status == "error":
            st.error(f"上一步失败：{stt.get('error', '')}")
        elif status == "interrupted":
            st.warning("上次运行被中断（界面重启？），可以重新点击对应按钮继续。")
        if prev is not None and prev != status and not running:
            st.session_state[f"_{key}_{job.id}"] = status
            st.rerun(scope="app")
        st.session_state[f"_{key}_{job.id}"] = status

    _panel()


def busy(job: Job | None) -> bool:
    return bool(job and is_running(job.id))


# 常用 edge-tts 音色（界面下拉用；其他音色可直接写进 job.json 的 voice）
VOICE_NAMES = {
    "zh-CN-YunxiNeural": "云希（男，年轻自然）", "zh-CN-XiaoxiaoNeural": "晓晓（女，温暖）",
    "zh-CN-XiaoyiNeural": "晓伊（女，活泼）", "zh-CN-YunjianNeural": "云健（男，激昂）",
    "zh-CN-YunyangNeural": "云扬（男，新闻播报）", "zh-CN-YunxiaNeural": "云夏（男孩）",
    "zh-CN-liaoning-XiaobeiNeural": "晓北（女，东北话）", "zh-CN-shaanxi-XiaoniNeural": "晓妮（女，陕西话）",
    "en-US-AndrewMultilingualNeural": "Andrew (male, warm)", "en-US-AvaMultilingualNeural": "Ava (female, bright)",
    "en-US-BrianMultilingualNeural": "Brian (male, casual)", "en-US-EmmaMultilingualNeural": "Emma (female, cheerful)",
    "en-US-GuyNeural": "Guy (male, news)", "en-US-AriaNeural": "Aria (female, clear)",
}
VOICES = {"zh": [v for v in VOICE_NAMES if v.startswith("zh-")], "en": [v for v in VOICE_NAMES if v.startswith("en-")]}


@st.cache_data(ttl=60, show_spinner=False)
def tool_status() -> dict:
    """{工具: (能否使用, 原因)}，缓存 60 秒（检查 ComfyUI 等要发请求）。"""
    from extensions.visuals.base import available_tools, tool_ready
    return {t: tool_ready(t) for t in available_tools()}
