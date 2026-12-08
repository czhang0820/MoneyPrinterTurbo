"""edge-tts 配音，带词级时间戳。

注意：en-US-AndrewNeural 实测当前不返回音频，英文默认用 en-US-AndrewMultilingualNeural。
"""
from __future__ import annotations

import asyncio
import json
import subprocess
import time
from pathlib import Path

import edge_tts
from loguru import logger

from extensions import settings

DEFAULT_VOICES = {
    "zh": "zh-CN-YunxiNeural",
    "en": "en-US-AndrewMultilingualNeural",
}
FALLBACK_VOICES = {
    "zh": ["zh-CN-XiaoxiaoNeural", "zh-CN-YunyangNeural"],
    "en": ["en-US-GuyNeural", "en-US-AriaNeural"],
}


async def _synth(text: str, voice: str, rate: str, out: Path) -> list[dict]:
    comm = edge_tts.Communicate(text, voice, rate=rate, boundary="WordBoundary")
    words = []
    with open(out, "wb") as f:
        async for ch in comm.stream():
            if ch["type"] == "audio":
                f.write(ch["data"])
            elif ch["type"] == "WordBoundary":
                s = ch["offset"] / 1e7
                words.append({"text": ch["text"], "start": round(s, 3),
                              "end": round(s + ch["duration"] / 1e7, 3)})
    return words


def probe_duration(path: Path | str) -> float:
    out = subprocess.run([settings.ffprobe(), "-v", "error", "-show_entries", "format=duration",
                          "-of", "default=nw=1:nk=1", str(path)], capture_output=True, text=True)
    return float(out.stdout.strip() or 0)


def synthesize(text: str, out_mp3: Path, lang: str = "zh", voice: str | None = None,
               rate: str = "+0%") -> dict:
    """合成一段配音，返回 {audio, duration, words, voice}。失败时换备用音色重试。"""
    out_mp3 = Path(out_mp3)
    out_mp3.parent.mkdir(parents=True, exist_ok=True)
    voices = [voice or DEFAULT_VOICES.get(lang, DEFAULT_VOICES["zh"])] + FALLBACK_VOICES.get(lang, [])
    last = None
    for v in voices:
        for attempt in range(2):
            try:
                words = asyncio.run(_synth(text, v, rate, out_mp3))
                dur = probe_duration(out_mp3)
                if dur <= 0:
                    raise RuntimeError("空音频")
                res = {"audio": str(out_mp3), "duration": round(dur, 3), "words": words, "voice": v}
                out_mp3.with_suffix(".words.json").write_text(
                    json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
                return res
            except Exception as e:
                last = e
                logger.warning(f"[tts] {v} 第 {attempt + 1} 次失败：{e}")
                time.sleep(1.5)
    raise RuntimeError(f"edge-tts 全部音色失败：{last}")
