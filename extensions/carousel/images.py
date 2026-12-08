"""图文配图：按 image.source 取得一张 PNG（带缓存）。

  ai       ai_image.image_png（ComfyUI / Codex 生图）
  stock    图库照片（Pexels / Pixabay 图片接口）
  frame    上传视频截一帧
  chart / diagram / code   现有画面工具渲染一小段，抽一帧后裁到内容区
失败时按 stock → ai 互相兜底，最后放弃（页面不放图）。
"""
from __future__ import annotations

import hashlib
import os
import json
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests
from loguru import logger

from extensions import adapter, settings

TOOL_SOURCES = ("chart", "diagram", "code")


def _key(img: dict, style_id: str, ratio: str) -> str:
    keep = {k: img.get(k) for k in ("source", "prompt", "query", "t", "spec")}
    extra = [style_id] if img["source"] in TOOL_SOURCES else []
    return hashlib.md5(json.dumps([keep, ratio] + extra, ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]


PICK_PROMPT = """你在给图文笔记挑配图。下面有 {n} 张候选照片（第 i 张从 0 开始编号）。

这张图所在位置的文字：{context}
检索词：{query}

逐张判断照片是否真的拍到了文字讲的东西（不是只沾边）。有水印、大段文字、明显不相干的人物或品牌标识算不合适。
best 填最合适的候选编号；都不合适填 -1。只输出 JSON。
"""


def _pick(paths: list[Path], query: str, context: str, log_dir: Path | None) -> int:
    from extensions.visuals.stock import SCHEMA, _enabled
    if not _enabled() or len(paths) == 0:
        return 0
    from extensions.llm import codex
    try:
        res = codex.run_json(PICK_PROMPT.format(n=len(paths), query=query, context=context or "（无）"), SCHEMA,
                             images=[str(p) for p in paths], effort="low", log_dir=log_dir, tag="carousel_stock_check")
    except Exception as e:  # noqa: BLE001  检查失败不阻塞：取第一张
        logger.warning(f"[carousel] 图库相关性检查失败，用第一张：{e}")
        return 0
    ok = {c["index"] for c in res.get("candidates", []) if c.get("relevant")}
    best = res.get("best", -1)
    return best if 0 <= best < len(paths) and best in ok else -1


def _stock(query: str, out: Path, portrait: bool, context: str = "", log_dir: Path | None = None) -> Path:
    from PIL import Image
    items = adapter.search_photos(query, "vertical" if portrait else "all") or adapter.search_photos(query, "all")
    got = []
    for k, it in enumerate(items[:3]):
        try:
            r = requests.get(it["url"], timeout=(20, 60))
            r.raise_for_status()
            p = out.with_name(f"{out.stem}_cand{k}.jpg")
            p.write_bytes(r.content)
            with Image.open(p) as im:  # 候选缩小一份给 Codex 看
                im.convert("RGB").resize((360, int(360 * im.height / im.width))).save(p.with_suffix(".thumb.jpg"))
            got.append((p, it))
        except Exception as e:  # noqa: BLE001
            logger.warning(f"[carousel] 图库图片下载失败：{e}")
    if not got:
        raise RuntimeError(f"图库没有找到“{query}”")
    k = _pick([p.with_suffix(".thumb.jpg") for p, _ in got], query, context, log_dir)
    try:
        if k < 0:
            raise RuntimeError(f"图库候选都不对题（{query}）")
        with Image.open(got[k][0]) as im:
            im.convert("RGB").save(out)
        out.with_suffix(".json").write_text(json.dumps(got[k][1], ensure_ascii=False), encoding="utf-8")
        return out
    finally:
        for p, _ in got:
            p.unlink(missing_ok=True)
            p.with_suffix(".thumb.jpg").unlink(missing_ok=True)


def _tool(img: dict, style: dict, out: Path, work: Path, ctx: dict) -> Path:
    """用视频画面工具渲染 5 秒，取动画走完后的一帧，裁掉标题区和大片留白。"""
    from PIL import Image
    from extensions.publish import _salient_box
    from extensions.visuals import render_visual
    from renderers.hyperframes import hf
    W, H = 1080, 1920
    seg = {"id": out.stem, "visual_tool": img["source"], "visual_spec": dict(img.get("spec") or {}),
           "narration": img.get("caption") or "", "on_screen_text": ""}
    work.mkdir(parents=True, exist_ok=True)
    res = render_visual(seg, 5.0, style, work, {**ctx, "size": (W, H), "quality": "draft"})
    if res["tool"] != img["source"]:
        raise RuntimeError(f"{img['source']} 渲染失败：{'; '.join(res.get('errors') or [])[:200]}")
    frame = work / "last.png"
    hf.first_frame(res["video"], frame, at=4.6)
    im = Image.open(frame).convert("RGB")
    lay = hf.panel_layout(seg["visual_spec"], style, W, H)
    im = im.crop((0, max(0, lay["body_top"] - 20), W, min(H, lay["body_top"] + lay["body_h"] + 20)))
    box = _salient_box(im, margin=0.05)
    if box:
        im = im.crop(box)
    im.save(out)
    return out


def fetch(img: dict, style: dict, out_dir: Path, ratio: str = "3:4", ctx: dict | None = None) -> Path | None:
    """取一张配图，返回 PNG 路径；失败返回 None（同时把错误写进 img['error']）。"""
    ctx = ctx or {}
    src = img.get("source") or "none"
    if src == "none":
        return None
    out_dir = Path(os.path.abspath(out_dir))
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / f"{_key(img, style.get('id', ''), ratio)}.png"
    if out.exists():
        return out
    portrait = ratio in ("3:4", "9:16")
    tries = [src] + (["ai"] if src == "stock" else ["stock"] if src == "ai" else [])
    errs = []
    for s in tries:
        try:
            if s == "ai":
                from extensions.visuals import ai_image
                prompt = img.get("prompt") or img.get("query") or img.get("caption")
                if not prompt:
                    raise RuntimeError("没有画面描述")
                png = ai_image.image_png(prompt, style, settings.STORAGE / (ctx.get("task_id") or "_shared") / "ai_images",
                                         ratio, log_dir=ctx.get("log_dir"))
                shutil.copy2(png, out)
            elif s == "stock":
                if not img.get("query") or not adapter.photo_providers():
                    raise RuntimeError("没有检索词或图库 key")
                _stock(img["query"], out, portrait, img.get("_context", ""), ctx.get("log_dir"))
            elif s == "frame":
                from extensions import source_video
                sv = ctx.get("source_video")
                if not sv:
                    raise RuntimeError("没有上传视频")
                t = min(max(0.0, float(img.get("t") or 0)), max(0.0, float(sv.get("duration") or 0) - 0.1))
                source_video.frame_at(sv["path"], t, out)
            elif s in TOOL_SOURCES:
                _tool(img, style, out, out_dir / f"_work_{out.stem}", ctx)
            else:
                raise RuntimeError(f"未知配图来源 {s}")
            if s != src:
                img["used_source"] = s
            return out
        except Exception as e:  # noqa: BLE001
            errs.append(f"{s}: {e}"[:200])
            logger.warning(f"[carousel] 配图失败 {s}：{e}")
    img["error"] = "; ".join(errs)
    return None


def _set_context(c: dict) -> None:
    """给每张图记下所在位置的文字（图库挑图时对照）。"""
    c["cover"].get("image", {})["_context"] = f"{c['cover'].get('title', '')} {c['cover'].get('subtitle', '')}"
    if c.get("kind") == "article":
        prev = ""
        for b in c.get("blocks", []):
            if b["type"] == "image" and b.get("image"):
                b["image"]["_context"] = f"{prev[-200:]} {b['image'].get('caption', '')}"
            elif b.get("text"):
                prev = b["text"]
    else:
        for sl in c.get("slides", []):
            sl.get("image", {})["_context"] = f"{sl.get('heading', '')} {sl.get('text', '')}"


def all_images(c: dict) -> list[dict]:
    """carousel 里所有 image 对象（封面、正文图片块、图集每张）。"""
    out = [c["cover"]["image"]]
    if c.get("kind") == "article":
        out += [b["image"] for b in c.get("blocks", []) if b["type"] == "image" and b.get("image")]
    else:
        out += [s["image"] for s in c.get("slides", [])]
    return [i for i in out if i and i.get("source", "none") != "none"]


def fetch_all(c: dict, style: dict, out_dir: Path, ratio: str = "3:4", ctx: dict | None = None,
              workers: int = 3, progress=None) -> dict:
    """并行取全部配图，结果写回 image['file']（相对 out_dir 的上级目录）。返回 {成功数, 失败数}。"""
    _set_context(c)
    imgs = all_images(c)
    done = [0]

    def one(img):
        p = fetch(img, style, out_dir, ratio, ctx)
        img["file"] = str(p) if p else ""
        done[0] += 1
        if progress:
            progress(done[0], len(imgs))
        return bool(p)

    with ThreadPoolExecutor(workers) as ex:
        ok = list(ex.map(one, imgs))
    for img in imgs:
        img.pop("_context", None)
    return {"ok": sum(ok), "failed": len(ok) - sum(ok)}
