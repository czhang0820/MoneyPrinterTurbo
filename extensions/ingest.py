"""输入解析：一句话 / 链接 / 视频 / 文档 → 统一的 {kind, text, title, meta}。

- text：原样
- url：requests 抓取 + 去标签提取正文；抓取失败时交给 Codex 联网阅读
- video：ffmpeg 抽音轨 → faster-whisper 转写（带时间）；有画面时 source_video.analyze 写场景表（source 工具用）
- file：txt / md 直接读
"""
from __future__ import annotations

import html
import re
import subprocess
from pathlib import Path

import requests
from loguru import logger

from extensions import settings

UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36"


def _html_to_text(raw: str) -> tuple[str, str]:
    title = ""
    m = re.search(r"<title[^>]*>(.*?)</title>", raw, re.S | re.I)
    if m:
        title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip()
    body = re.sub(r"(?is)<(script|style|noscript|svg|header|footer|nav|aside)[^>]*>.*?</\1>", " ", raw)
    m = re.search(r"(?is)<article[^>]*>(.*?)</article>", body)
    if m and len(m.group(1)) > 500:
        body = m.group(1)
    body = re.sub(r"(?i)<br\s*/?>|</p>|</h\d>|</li>|</div>", "\n", body)
    text = html.unescape(re.sub(r"<[^>]+>", " ", body))
    lines = [re.sub(r"[ \t　]+", " ", ln).strip() for ln in text.splitlines()]
    lines = [ln for ln in lines if len(ln) >= 12]
    return title, "\n".join(lines)


def load_url(url: str, log_dir: Path | None = None, hint: str = "") -> dict:
    """hint：已知标题（如热点标题）。三级回退：requests → 无头浏览器渲染 → Codex 联网阅读 → 只用 hint。"""
    from extensions.visuals.webpage import is_blocked
    try:
        r = requests.get(url, headers={"User-Agent": UA}, timeout=20)
        r.encoding = r.apparent_encoding or r.encoding
        title, text = _html_to_text(r.text)
        if len(text) > 200 and not is_blocked(title, text[:1500]):
            return {"kind": "url", "url": url, "title": title, "text": (title + "\n" + text)[:12000],
                    "meta": {"via": "requests", "status": r.status_code}}
    except Exception as e:
        logger.warning(f"[ingest] 抓取失败 {url}: {e}")
    try:
        from extensions.visuals.webpage import read_rendered
        rr = read_rendered(url)
        if len(rr["text"]) > 200:
            return {"kind": "url", "url": url, "title": rr["title"], "text": (rr["title"] + "\n" + rr["text"])[:12000],
                    "meta": {"via": "browser"}}
    except Exception as e:
        logger.warning(f"[ingest] 浏览器读取失败 {url}: {e}")
    # 回退：让 Codex 联网读这个链接（或检索同一篇文章的其他来源）
    from extensions.llm import codex
    schema = {"type": "object", "additionalProperties": False, "required": ["ok", "title", "published", "summary"],
              "properties": {"ok": {"type": "boolean"}, "title": {"type": "string"}, "published": {"type": "string"},
                             "summary": {"type": "string"}}}
    res = codex.run_json(
        f"请联网阅读这篇文章：{url}" + (f"（标题可能是：{hint}）" if hint else "") +
        "。原链接打不开时，按标题搜索同一篇文章的转载或报道。提炼标题、发布时间（未知填空）和 800 字以内的事实摘要，不要编造。"
        "摘要只写文章内容本身，不要描述访问过程；完全找不到内容时 ok=false、summary 留空。",
        schema, web_search=True, log_dir=log_dir, tag="ingest_url")
    if not res["ok"] or len(res["summary"]) < 30:
        return {"kind": "text", "url": url, "title": hint, "text": hint or url, "meta": {"via": "hint"}}
    return {"kind": "url", "url": url, "title": res["title"],
            "text": f"{res['title']}\n发布时间：{res['published']}\n{res['summary']}", "meta": {"via": "codex"}}


def transcribe(media: Path, out_dir: Path, model: str = "small") -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    wav = out_dir / "audio16k.wav"
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(media), "-vn", "-ac", "1",
                    "-ar", "16000", str(wav)], check=True)
    from faster_whisper import WhisperModel
    m = WhisperModel(model, device="cpu", compute_type="int8")
    segs, info = m.transcribe(str(wav), vad_filter=True)
    segs = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segs]
    text = "".join(s["text"] for s in segs).strip()
    (out_dir / "transcript.txt").write_text(text, encoding="utf-8")
    return {"text": text, "language": info.language, "segments": segs}


def load(inp: dict, work_dir: Path, log_dir: Path | None = None) -> dict:
    kind = inp.get("kind", "text")
    work_dir.mkdir(parents=True, exist_ok=True)
    if kind == "url":
        return load_url(inp["url"], log_dir, hint=inp.get("radar_title", ""))
    if kind == "video":
        tr = transcribe(Path(inp["path"]), work_dir)
        from extensions import source_video
        src = source_video.analyze(inp["path"], work_dir, tr["segments"], log_dir)
        text = tr["text"]
        if not text and src["scenes"]:  # 无语音的视频：用画面描述当素材
            text = "\n".join(f"{s['start']:.0f}s：{s['desc']}" for s in src["scenes"] if s.get("desc"))
        return {"kind": "video", "title": Path(inp["path"]).name, "text": text[:12000],
                "meta": {"language": tr["language"], "path": inp["path"], "has_video": src["has_video"],
                         "scenes": len(src["scenes"])}}
    if kind == "file":
        p = Path(inp["path"])
        return {"kind": "file", "title": p.name, "text": p.read_text(encoding="utf-8", errors="replace")[:12000],
                "meta": {"path": str(p)}}
    text = inp.get("text", "").strip()
    m = re.fullmatch(r"https?://\S+", text)
    if m:
        return load_url(text, log_dir)
    return {"kind": "text", "title": "", "text": text, "meta": {}}
