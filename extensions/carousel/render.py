"""图文排版出图：carousel.json + 配图 → 一页页 PNG（Playwright 截图，自动分页）。"""
from __future__ import annotations

import html
import os
import json
import re
import shutil
from pathlib import Path

from loguru import logger

from extensions import settings

SIZES = {"3:4": (1080, 1440), "9:16": (1080, 1920), "1:1": (1080, 1080)}
TEXT = {
    "zh": {"words": "全文约 {n} 字", "read": "阅读约 {m} 分钟", "summary": "要点回顾", "ask": "评论区聊聊",
           "sources": "资料来源", "swipe": "左滑查看 →"},
    "en": {"words": "{n} words", "read": "{m} min read", "summary": "Key takeaways", "ask": "Tell me in the comments",
           "sources": "Sources", "swipe": "Swipe →"},
}


def _esc(o):
    if isinstance(o, str):
        return html.escape(o, quote=True)
    if isinstance(o, list):
        return [_esc(x) for x in o]
    if isinstance(o, dict):
        return {k: _esc(v) for k, v in o.items()}
    return o


def rich(text: str, lang: str = "zh") -> str:
    """转义 + [[强调]] → <em> + 中文里数字/英文串不断行。"""
    t = html.escape((text or "").translate(str.maketrans({"’": "'", "‘": "'"})), quote=False)
    t = re.sub(r"\[\[(.+?)\]\]", r"<em>\1</em>", t).replace("[[", "").replace("]]", "")
    if lang != "en":
        t = re.sub(r"(<[^>]+>)|([0-9A-Za-z][0-9A-Za-z°%.+\-]*)",
                   lambda m: m.group(1) or f'<span class="nw">{m.group(2)}</span>', t)
    return t


def _fmt_words(n: int, lang: str) -> str:
    if lang == "en":
        return f"{n:,}"
    return f"{n:,}" if n < 10000 else f"{n / 10000:.1f} 万"


def page_html(c: dict, style: dict, size: str, base: Path, author: str = "") -> str:
    """生成整份 HTML（所有页）；图片路径写成相对 base 的路径。"""
    from renderers.hyperframes import hf
    W, H = SIZES[size]
    lang = c.get("lang", "zh")
    T = dict(TEXT.get(lang, TEXT["zh"]))
    T["words"] = T["words"].format(n=_fmt_words(int(c.get("words") or 0), lang))
    T["read"] = T["read"].format(m=c.get("read_min") or 1)

    def rel(img: dict | None) -> str:
        f = ((img or {}).get("file") or "").removeprefix("\\\\?\\")  # Windows 扩展路径前缀
        if not f or not Path(f).exists():
            return ""
        try:
            return Path(os.path.abspath(f)).relative_to(Path(os.path.abspath(base))).as_posix()
        except ValueError:
            return Path(os.path.abspath(f)).as_uri()

    e = _esc(c)
    e["cover"]["img"] = rel(c["cover"].get("image"))
    e["cover"]["title_html"] = rich(c["cover"].get("title") or c.get("title", ""), lang)
    e["cover"]["subtitle_html"] = rich(c["cover"].get("subtitle") or "", lang)
    if c.get("kind") == "article":
        for be, b in zip(e["blocks"], c["blocks"]):
            be["img"] = rel(b.get("image")) if b["type"] == "image" else ""
            be["tool"] = b["type"] == "image" and (b.get("image") or {}).get("source") in ("chart", "diagram", "code")
            be.setdefault("items", [])
    else:
        for se, s in zip(e["slides"], c["slides"]):
            se["img"] = rel(s.get("image"))
            heading, text = s.get("heading") or "", s.get("text") or ""
            if not heading:  # 没有标题：正文当标题
                heading, text = text, ""
            se["heading_html"], se["text_html"] = rich(heading, lang), rich(text, lang)
            se["long"] = len(heading) > (24 if lang == "zh" else 60)
            se["fit"] = (s.get("image") or {}).get("source") in ("chart", "diagram", "code")
    p = dict(style.get("palette", {}))
    p.setdefault("bg", "#ffffff")
    p.setdefault("ink", "#111111")
    p.setdefault("accent", "#e4572e")
    for k, v in (("bg2", p["bg"]), ("muted", p["ink"]), ("accent2", p["accent"]), ("card", p.get("bg2") or p["bg"])):
        p.setdefault(k, v)
    fonts = {"display": '"Microsoft YaHei", sans-serif', "body": '"Microsoft YaHei", sans-serif',
             "display_weight": 900, "body_weight": 400, **(style.get("fonts") or {})}
    fonts.setdefault("kicker", fonts["body"])
    fs = 40 if lang == "zh" else 38
    return hf._env.get_template("carousel.html.j2").render(
        W=W, H=H, lang=lang, kind=c.get("kind", "article"), c=e, title_raw=c.get("title", ""), p=p,
        fonts=fonts, style_id=style.get("id", ""), css_page=style.get("css_page") or "",
        pad=84 if W >= 1080 else 64, fs=fs, t=T, author=html.escape(author or ""))


def render(c: dict, style: dict, out_dir: Path, size: str = "3:4", author: str | None = None) -> list[Path]:
    """出全部页面 PNG 到 out_dir/pages/（先清空），返回路径列表。"""
    from playwright.sync_api import sync_playwright
    out_dir = Path(os.path.abspath(out_dir))
    pages = out_dir / "pages"
    shutil.rmtree(pages, ignore_errors=True)
    pages.mkdir(parents=True, exist_ok=True)
    W, H = SIZES[size]
    author = settings.env("CAROUSEL_AUTHOR") or "" if author is None else author
    f = out_dir / "carousel.html"
    f.write_text(page_html(c, style, size, out_dir, author), encoding="utf-8")
    out = []
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=settings.chrome_bin())
        try:
            page = browser.new_page(viewport={"width": W, "height": H})
            page.goto(f.as_uri(), wait_until="load")
            page.wait_for_function("() => window.__ready", timeout=30000)
            kinds = page.evaluate("() => window.__pages")
            els = page.locator(".page")
            for i in range(els.count()):
                png = pages / f"{i + 1:02d}.png"
                els.nth(i).screenshot(path=str(png))
                out.append(png)
        finally:
            browser.close()
    (pages / "pages.json").write_text(json.dumps({"size": size, "kinds": kinds, "files": [p.name for p in out]},
                                                  ensure_ascii=False), encoding="utf-8")
    logger.info(f"[carousel] 出图 {len(out)} 页（{size}）→ {pages}")
    return out
