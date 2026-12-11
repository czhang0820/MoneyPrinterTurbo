"""webpage：Playwright 截取新闻/网页（移动端排版），定位关键句，HyperFrames 推拉镜头 + 荧光笔高亮。

visual_spec:
  url: 文章页地址（新闻类必须来自查证来源）
  highlight: 页面上要高亮的原文片段（可选；找不到则改为缓慢滚动）
  heading: 叠在顶部的一句话（可选）
  tag: 左上角标签（默认“原文”）
  fallback: {layout, heading, ...}  截图失败时的 motion 卡片
截图失败（超时、拦截、空白页）抛异常，由统一入口降级为 motion。
"""
from __future__ import annotations

import hashlib
import json
import shutil
from pathlib import Path
from urllib.parse import urlparse

from loguru import logger

from extensions import settings
from extensions.visuals.base import register

MOBILE_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 "
             "(KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1")
HIDE_OVERLAYS = """
() => {
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if ((cs.position === 'fixed' || cs.position === 'sticky') && el.offsetHeight < innerHeight * 0.9) el.style.setProperty('display','none','important');
  }
  // 弹窗/遮罩/登录框
  for (const el of document.querySelectorAll('[role=dialog], [aria-modal=true], [class*=modal], [class*=Modal], [class*=dialog], [class*=Dialog], [class*=popup], [class*=Popup], [class*=mask], [class*=Mask], [class*=overlay], [class*=cookie], [id*=cookie]')) {
    const r = el.getBoundingClientRect();
    if (r.width > innerWidth * 0.4 && r.height > 80) el.style.setProperty('display','none','important');
  }
  document.documentElement.style.overflow = 'visible'; document.body.style.overflow = 'visible';
}
"""
FIND_TEXT = """
(needle) => {
  // 统一写法：去空白、转小写、弯引号/破折号转直的；记住每个字符在原文里的位置
  const canon = (c) => ({'\u2018':"'", '\u2019':"'", '\u201c':'"', '\u201d':'"', '\u2013':'-', '\u2014':'-', '\u00a0':' '}[c] || c).toLowerCase();
  const norm = (t) => { let out = '', map = []; for (let i = 0; i < t.length; i++) { const c = canon(t[i]); if (/\\s/.test(c)) continue; out += c; map.push(i); } return { out, map }; };
  const N = norm(needle || '').out;
  if (N.length < 2) return null;
  const isWord = (c) => /[A-Za-z0-9]/.test(c || '');
  const blocks = [...document.querySelectorAll('p, li, blockquote, h1, h2, h3, h4, td, figcaption, dd')]
    .filter(b => b.offsetParent && (b.innerText || '').trim().length > 0);
  const index = blocks.map(b => {
    const nodes = [], walker = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
    let raw = '';
    for (let n = walker.nextNode(); n; n = walker.nextNode()) { nodes.push([n, raw.length]); raw += n.nodeValue; }
    return { b, nodes, raw, ...norm(raw) };
  });
  const locate = (blk, rawPos) => {   // 原文位置 → (文本节点, 偏移)
    let k = blk.nodes.length - 1;
    while (k > 0 && blk.nodes[k][1] > rawPos) k--;
    return [blk.nodes[k][0], rawPos - blk.nodes[k][1]];
  };
  const hit = (blk, at, len) => {
    let a = blk.map[at], z = blk.map[at + len - 1] + 1;
    while (a > 0 && isWord(blk.raw[a - 1]) && isWord(blk.raw[a])) a--;           // 扩到整词，不框半个单词
    while (z < blk.raw.length && isWord(blk.raw[z]) && isWord(blk.raw[z - 1])) z++;
    const rg = document.createRange();
    rg.setStart(...locate(blk, a)); rg.setEnd(...locate(blk, z));
    const r = rg.getBoundingClientRect(), pr = blk.b.getBoundingClientRect();
    if (r.width < 8 || r.height < 6) return null;
    return { len, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height,
             px: Math.min(r.left, pr.left) + scrollX, pw: Math.max(r.right, pr.right) - Math.min(r.left, pr.left) };
  };
  // 先找整句；找不到再逐步缩短（从两头去掉），优先保留开头
  const tries = [N.length, ...[0.8, 0.6, 0.45, 0.3].map(f => Math.round(N.length * f))].filter((l, i, a) => l >= Math.min(6, N.length) && a.indexOf(l) === i);
  for (const len of tries) {
    for (let off = 0; off + len <= N.length; off += Math.max(1, Math.floor(len / 3))) {
      const piece = N.slice(off, off + len);
      for (const blk of index) {
        const at = blk.out.indexOf(piece);
        if (at >= 0) { const r = hit(blk, at, len); if (r) return r; }
      }
      if (len === N.length) break;
    }
  }
  return null;
}
"""


LEAD_PARA = """
() => {
  for (const p of document.querySelectorAll('article p, main p, p')) {
    const t = (p.innerText || '').trim();
    const r = p.getBoundingClientRect();
    if (t.length >= 40 && r.width > 200 && r.top + scrollY > 80) return { len: 0, x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: Math.min(r.height, 360), px: r.left + scrollX, pw: r.width, lead: true };
  }
  return null;
}
"""


_BLOCK_RE = None


def is_blocked(title: str, text: str) -> bool:
    """反爬/验证/登录墙页面。"""
    global _BLOCK_RE
    import re
    if _BLOCK_RE is None:
        _BLOCK_RE = re.compile(r"安全检测|安全验证|人机验证|验证码|滑动验证|访问过于频繁|Just a moment|Attention Required|"
                               r"verify you are human|captcha|Access Denied|请登录后|登录后查看", re.I)
    blob = f"{title}\n{text}"
    return bool(_BLOCK_RE.search(blob)) and len(text) < 1500


def read_rendered(url: str, timeout_ms: int = 30000) -> dict:
    """用无头浏览器读取渲染后的正文：{title, text}；被拦截抛异常。"""
    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=settings.chrome_bin(),
                                    args=["--disable-blink-features=AutomationControlled"])
        try:
            page = browser.new_context(user_agent=MOBILE_UA, locale="zh-CN", is_mobile=True,
                                       viewport={"width": 432, "height": 768}).new_page()
            page.goto(url, wait_until="domcontentloaded", timeout=timeout_ms)
            try:
                page.wait_for_load_state("networkidle", timeout=8000)
            except Exception:
                pass
            title = page.title()
            text = page.evaluate("""() => {
                let best = null, bestLen = 0;
                for (const el of document.querySelectorAll('article, main, section, div')) {
                  let n = 0;
                  for (const c of el.children) if (c.tagName === 'P' || c.tagName === 'H2' || c.tagName === 'H3') n += c.innerText.length;
                  if (n > bestLen) { bestLen = n; best = el; }
                }
                const h = document.querySelector('h1');
                return ((h ? h.innerText + ' // ' : '') + ((best && bestLen > 200) ? best : document.body).innerText) || ''; }""")
        finally:
            browser.close()
    if is_blocked(title, text):
        raise RuntimeError(f"页面被反爬拦截：{title}")
    return {"title": title, "text": text}


def capture(url: str, out_png: Path, highlight: str = "", landscape: bool = False,
            max_css_height: int = 4200, timeout_ms: int = 30000) -> dict:
    """截图并返回 {png, width, height, bbox(px)|None, title}。"""
    from playwright.sync_api import sync_playwright

    vw, vh, dpr = (1280, 720, 1.5) if landscape else (432, 768, 2.5)
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=settings.chrome_bin(), args=["--disable-blink-features=AutomationControlled"])
        try:
            ctx = browser.new_context(viewport={"width": vw, "height": vh}, device_scale_factor=dpr,
                                      user_agent=None if landscape else MOBILE_UA, locale="zh-CN",
                                      is_mobile=not landscape, has_touch=not landscape)
            page = ctx.new_page()
            page.goto(url, wait_until="domcontentloaded", timeout=timeout_ms)
            try:
                page.wait_for_load_state("networkidle", timeout=8000)
            except Exception:
                pass
            page.evaluate("() => window.scrollTo(0, document.body.scrollHeight / 3)")
            page.wait_for_timeout(800)
            page.evaluate("() => window.scrollTo(0, 0)")
            page.keyboard.press("Escape")
            page.evaluate(HIDE_OVERLAYS)
            page.wait_for_timeout(300)
            title = page.title()
            head_text = page.evaluate("() => (document.body && document.body.innerText || '').slice(0, 600)")
            if is_blocked(title, head_text):
                raise RuntimeError(f"页面被反爬拦截：{title or head_text[:40]}")
            body_h = page.evaluate("() => Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)")
            box = page.evaluate(FIND_TEXT, highlight) if highlight else None
            if not box:  # 找不到指定文字：聚焦正文第一段
                box = page.evaluate(LEAD_PARA)
            top = 0
            if box and box["y"] > max_css_height * 0.7:  # 高亮在很下方：截取以它为中心的一段
                top = max(0, int(box["y"] - max_css_height * 0.4))
            clip_h = min(max_css_height, max(vh, body_h - top))
            page.screenshot(path=str(out_png), clip={"x": 0, "y": top, "width": vw, "height": clip_h}, full_page=True)
        finally:
            browser.close()
    text_len = len(title or "")
    bbox = None
    if box:
        bbox = {k: int(v * dpr) for k, v in (("x", box["x"]), ("y", box["y"] - top), ("w", box["w"]), ("h", box["h"]),
                                              ("px", box.get("px", 0)), ("pw", box.get("pw", vw)))}
    from PIL import Image
    with Image.open(out_png) as im:
        w, h = im.size
        # 空白页检测：颜色太单一视为失败
        colors = im.convert("L").resize((64, 64)).getcolors(4096) or []
    if len(colors) < 6 or text_len == 0 and h < vh * dpr * 0.6:
        raise RuntimeError("截图疑似空白或被拦截")
    return {"png": str(out_png), "width": w, "height": h, "bbox": bbox, "title": title}


@register("webpage")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    from renderers.hyperframes import hf

    url = (spec.get("url") or "").strip()
    if not url.startswith(("http://", "https://")):
        raise ValueError("webpage spec 缺少有效 url")
    out_dir = Path(out_dir)
    proj = hf._project(out_dir / "proj")
    W, H = ctx.get("size", (1080, 1920))
    # 同一任务内同一 url+高亮 复用截图
    cache_dir = settings.STORAGE / (ctx.get("task_id") or "_shared") / "webshots"
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = hashlib.md5(json.dumps([url, spec.get("highlight", ""), W > H, 3]).encode()).hexdigest()[:10]  # 3 = 按整段定位原句
    png, meta_f = cache_dir / f"{key}.png", cache_dir / f"{key}.json"
    if png.exists() and meta_f.exists():
        meta = json.loads(meta_f.read_text(encoding="utf-8"))
    else:
        meta = capture(url, png, spec.get("highlight", ""), landscape=W > H)
        meta_f.write_text(json.dumps(meta, ensure_ascii=False), encoding="utf-8")
    shutil.copy2(png, proj / "shot.png")
    scale = W / meta["width"]
    img_w, img_h = W, int(meta["height"] * scale)
    b = meta.get("bbox")
    has_box = bool(b)
    # 段落范围（旧缓存没有：当作整页宽，不放大）
    px, pw = ((int(b.get("px", 0) * scale), int(b.get("pw", meta["width"]) * scale)) if b else (0, W))
    bx, by, bw, bh = ((int(b["x"] * scale), int(b["y"] * scale), int(b["w"] * scale), int(b["h"] * scale))
                      if b else (0, 0, 0, 0))
    domain = urlparse(url).netloc.replace("www.", "")
    heading = spec.get("heading") or ""
    top_h = 250 if heading else 150
    cap_top = int(H * float((style.get("captions") or {}).get("position_pct", 78)) / 100)
    bot_y = max(top_h + 300, cap_top - 170)
    focus_y = round((top_h + bot_y) / 2 / H, 3)
    page = hf._env.get_template("webpage.html.j2").render(
        W=W, H=H, D=round(duration, 3), FPS=30, s=hf._D(style), img_w=img_w, img_h=img_h,
        has_box=has_box, bx=bx, by=by, bw=bw, bh=bh, px=px, pw=pw, focus_y=focus_y, top_h=top_h, bot_y=bot_y,
        tag=spec.get("tag") or "原文", domain=domain, heading=heading)
    (proj / "index.html").write_text(page, encoding="utf-8")
    if not has_box and spec.get("highlight"):
        logger.info(f"[webpage] 未在页面找到高亮文字，改为滚动：{spec.get('highlight')[:30]}")
    return hf.run_render(proj, out_dir / "webpage.mp4", quality=ctx.get("quality", "standard"))
