"""实时网页录屏（Playwright + CDP screencast → ffmpeg 恒定帧率 MP4）。

给 Anatomy 这类用 requestAnimationFrame 实时驱动、无法逐帧渲染的交互图用。
"""
from __future__ import annotations

import base64
import subprocess
import time
from pathlib import Path

from extensions import settings


def record(url: str, out_mp4: Path, duration: float, *, width: int = 1080, height: int = 1080, scale: float = 1.5,
           select: str | None = None, warmup: float = 1.8, fps: int = 30, theme: str = "light",
           actions: list[dict] | None = None) -> dict:
    """录制 url（file:// 或 http）duration 秒。select：只保留该元素区域。actions：[{at, hover:[fx,fy]} | {at, key}]。"""
    from playwright.sync_api import sync_playwright

    out_mp4 = Path(out_mp4)
    frames_dir = out_mp4.parent / (out_mp4.stem + "_frames")
    frames_dir.mkdir(parents=True, exist_ok=True)
    for f in frames_dir.glob("*.jpg"):
        f.unlink()
    frames: list[tuple[float, Path]] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=settings.chrome_bin(),
                                    args=["--disable-background-timer-throttling", "--disable-renderer-backgrounding",
                                          "--enable-gpu-rasterization", "--ignore-gpu-blocklist"])
        try:
            # screencast 帧按 CSS 像素输出、忽略 DPR：用放大的视口 + CSS zoom 获得高清帧
            VW, VH = int(width * scale), int(height * scale)
            ctx = browser.new_context(viewport={"width": VW, "height": VH}, device_scale_factor=1,
                                      color_scheme=theme)
            page = ctx.new_page()
            errors: list[str] = []
            page.on("pageerror", lambda e: errors.append(str(e)[:200]))
            page.goto(url, wait_until="load", timeout=60000)
            if scale != 1:
                page.evaluate(f"document.documentElement.style.zoom = '{scale}'")
                page.wait_for_timeout(300)
            clip = None
            if select:
                try:
                    page.wait_for_selector(select, timeout=8000)
                    clip = page.evaluate("""(sel) => { const e = [...document.querySelectorAll(sel)].find(x => x.getBoundingClientRect().width > 40);
                        if (!e) return null; e.scrollIntoView({block:'center'}); const r = e.getBoundingClientRect();
                        return {x:r.x, y:r.y, w:r.width, h:r.height}; }""", select)
                except Exception:
                    clip = None
            page.mouse.move(VW - 2, VH - 2)  # 鼠标移出图形，让 idle tour 开始
            page.wait_for_timeout(int(warmup * 1000))
            cdp = ctx.new_cdp_session(page)
            t_start = [None]

            def on_frame(ev):
                ts = ev["metadata"].get("timestamp") or time.time()
                if t_start[0] is None:
                    t_start[0] = ts
                fp = frames_dir / f"{len(frames):05d}.jpg"
                fp.write_bytes(base64.b64decode(ev["data"]))
                frames.append((ts - t_start[0], fp))
                try:
                    cdp.send("Page.screencastFrameAck", {"sessionId": ev["sessionId"]})
                except Exception:
                    pass

            cdp.on("Page.screencastFrame", on_frame)
            cdp.send("Page.startScreencast", {"format": "jpeg", "quality": 92, "everyNthFrame": 1,
                                              "maxWidth": VW, "maxHeight": VH})
            t0 = time.time()
            pending = sorted(actions or [], key=lambda a: a.get("at", 0))
            while time.time() - t0 < duration + 0.3:
                now = time.time() - t0
                while pending and pending[0].get("at", 0) <= now:
                    a = pending.pop(0)
                    if a.get("hover") and clip:
                        page.mouse.move(clip["x"] + clip["w"] * a["hover"][0], clip["y"] + clip["h"] * a["hover"][1], steps=12)
                    if a.get("key"):
                        page.keyboard.press(a["key"])
                page.wait_for_timeout(30)
            cdp.send("Page.stopScreencast")
            page.wait_for_timeout(200)
        finally:
            browser.close()
    if len(frames) < 5:
        raise RuntimeError(f"录屏帧数太少（{len(frames)}），页面可能没有动画或渲染失败")
    # concat 清单：按真实时间戳写每帧时长 → 恒定帧率
    lst = frames_dir / "frames.txt"
    rows = []
    for i, (t, fp) in enumerate(frames):
        nxt = frames[i + 1][0] if i + 1 < len(frames) else t + 1 / fps
        rows.append(f"file '{fp.name}'\nduration {max(0.001, nxt - t):.4f}")
    rows.append(f"file '{frames[-1][1].name}'")
    lst.write_text("\n".join(rows), encoding="utf-8")
    vf = []
    if clip:
        from PIL import Image
        fw, fh = Image.open(frames[0][1]).size
        k = fw / VW  # Chrome 128+：CSS zoom 下 getBoundingClientRect 已是视口坐标
        x, y = max(0, int(clip["x"] * k)) // 2 * 2, max(0, int(clip["y"] * k)) // 2 * 2
        w = min(int(clip["w"] * k), fw - x) // 2 * 2
        h = min(int(clip["h"] * k), fh - y) // 2 * 2
        if w > 40 and h > 40:
            vf.append(f"crop={w}:{h}:{x}:{y}")
    vf += [f"fps={fps}", "scale=trunc(iw/2)*2:trunc(ih/2)*2", "format=yuv420p"]
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst),
                    "-vf", ",".join(vf), "-t", f"{duration:.3f}", "-c:v", "libx264", "-crf", "17", "-preset", "medium",
                    str(out_mp4)], check=True, cwd=frames_dir)
    from extensions.pipeline_checks import probe
    v = next(st for st in probe(out_mp4)["streams"] if st["codec_type"] == "video")
    return {"mp4": str(out_mp4), "frames": len(frames), "errors": errors, "width": v["width"], "height": v["height"]}


def content_box(png: Path, tol: int = 28, margin: float = 0.04, min_frac: float = 0.002) -> tuple[int, int, int, int] | None:
    """按画面主色（背景）找内容外框，返回 (x, y, w, h)；找不到返回 None。"""
    import numpy as np
    from PIL import Image
    im = np.asarray(Image.open(png).convert("RGB")).astype(np.int16)
    h, w, _ = im.shape
    small = im[::4, ::4].reshape(-1, 3)
    vals, counts = np.unique(small // 8, axis=0, return_counts=True)
    bg = vals[counts.argmax()] * 8 + 4
    diff = np.abs(im - bg).max(axis=2) > tol
    cols = np.where(diff.sum(axis=0) > h * min_frac)[0]
    rows = np.where(diff.sum(axis=1) > w * min_frac)[0]
    if len(cols) < 2 or len(rows) < 2:
        return None
    x0, x1, y0, y1 = cols[0], cols[-1], rows[0], rows[-1]
    mx, my = int((x1 - x0) * margin) + 8, int((y1 - y0) * margin) + 8
    x0, y0 = max(0, x0 - mx), max(0, y0 - my)
    x1, y1 = min(w, x1 + mx), min(h, y1 + my)
    return int(x0) // 2 * 2, int(y0) // 2 * 2, int(x1 - x0) // 2 * 2, int(y1 - y0) // 2 * 2


def autocrop(mp4: Path, out_mp4: Path, sample_at: float | None = None) -> dict:
    """取一帧（默认最后 0.3 秒）算内容外框，裁掉四周留白。"""
    from extensions.pipeline_checks import probe
    info = probe(mp4)
    dur = float(info["format"]["duration"])
    v = next(s for s in info["streams"] if s["codec_type"] == "video")
    png = Path(out_mp4).with_suffix(".sample.png")
    t = sample_at if sample_at is not None else max(0, dur - 0.3)
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-ss", f"{t:.2f}", "-i", str(mp4), "-frames:v", "1",
                    str(png)], check=True)
    box = content_box(png)
    if not box or (box[2] >= v["width"] * 0.95 and box[3] >= v["height"] * 0.95):
        return {"mp4": str(mp4), "width": v["width"], "height": v["height"]}
    x, y, w, h = box
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(mp4), "-vf", f"crop={w}:{h}:{x}:{y}",
                    "-c:v", "libx264", "-crf", "16", "-preset", "medium", "-pix_fmt", "yuv420p", str(out_mp4)],
                   check=True)
    return {"mp4": str(out_mp4), "width": w, "height": h}
