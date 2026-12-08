"""stock：经 MoneyPrinterTurbo 素材模块搜索 Pexels / Pixabay / Coverr 空镜。

visual_spec:
  query: 英文检索词（必填）
  alt_queries: [备选检索词]
  must_show: 画面里必须看得到的东西（中文一句话，如“天空中的彩虹”；可省，省略时按口播和 query 判断）
  dim: 0~1 压暗程度（默认 0.35，给字幕留对比度）
  fallback: {layout, heading, ...}  降级为 motion 卡片时使用
没有配置任何素材 key 时抛 SkipTool，由统一入口降级为 motion。

相关性检查（默认开，.env STOCK_CHECK=0 关闭）：每个检索词取前 3 个候选，各抽 3 帧拼图，
让 Codex 看图判断是否真的拍到了要的东西；都不对题就换下一个检索词，全部不对题则报错 → 降级。
结果写在 out_dir/stock_check.json。
"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

from loguru import logger

from extensions import adapter, settings
from extensions.visuals.base import SkipTool, register

PER_QUERY = 3
MAX_QUERIES = 3

SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["candidates", "best"],
    "properties": {
        "candidates": {"type": "array", "items": {
            "type": "object", "additionalProperties": False,
            "required": ["index", "relevant", "score", "reason"],
            "properties": {"index": {"type": "integer"}, "relevant": {"type": "boolean"},
                           "score": {"type": "integer", "description": "0~10 与需求的匹配度"},
                           "reason": {"type": "string"}}}},
        "best": {"type": "integer", "description": "最合适候选的 index；全都不合适填 -1"},
    },
}

PROMPT = """你在给竖屏科普短视频挑实拍空镜。下面有 {n} 张图，第 i 张（从 0 开始）是第 i 个候选视频的 3 个时间点截图（左→右）。

这个镜头的口播：{narration}
画面大字：{ost}
检索词：{query}
画面必须看得到：{must}

逐个判断候选是否真的拍到了需要的东西（不是只沾边：例如要“彩虹”，画面里必须看得到彩虹；
要“雨滴”，就要看得到雨滴或下雨）。有水印、大段文字、明显不相干的人物或品牌标识算不合适。
relevant=true 只给真正能支撑口播的候选；score 0~10。best 填最合适且 relevant 的候选 index，都不合适填 -1。
只输出 JSON。
"""


def _enabled() -> bool:
    return (settings.env("STOCK_CHECK") or "1").strip().lower() not in ("0", "false", "no", "off")


def _sheet(video: str, out_png: Path) -> Path | None:
    from extensions.pipeline_checks import probe
    from extensions.qa.keyframes import shot_sheet
    try:
        dur = float(probe(Path(video)).get("format", {}).get("duration") or 0) or 3.0
        return shot_sheet(video, dur, out_png, width=320)
    except Exception as e:  # noqa: BLE001
        logger.info(f"[stock] 截图失败 {video}: {e}")
        return None


def _pick(cands: list[dict], spec: dict, ctx: dict, query: str, out_dir: Path, log: list) -> dict | None:
    """让 Codex 看候选截图挑一个；关闭检查时直接取第一个。"""
    if not _enabled():
        return cands[0]
    from extensions.llm import codex
    sheets = []
    for k, c in enumerate(cands):
        s = _sheet(c["path"], out_dir / f"cand_{len(log)}_{k}.png")
        if s:
            sheets.append((k, s))
    if not sheets:
        return None
    prompt = PROMPT.format(n=len(sheets), narration=ctx.get("narration") or "（无）",
                           ost=ctx.get("on_screen_text") or "（无）", query=query,
                           must=spec.get("must_show") or "（按口播和检索词判断）")
    try:
        res = codex.run_json(prompt, SCHEMA, images=[s for _, s in sheets], effort="low",
                             log_dir=out_dir / "logs", tag="stock_check")
    except Exception as e:  # noqa: BLE001  检查本身失败：不阻塞出片，取第一个
        logger.warning(f"[stock] 相关性检查失败，直接用第一个候选：{e}")
        log.append({"query": query, "error": str(e)[:300]})
        return cands[sheets[0][0]]
    log.append({"query": query, "urls": [cands[k]["url"] for k, _ in sheets], **res})
    best = res.get("best", -1)
    ok = {c["index"]: c for c in res.get("candidates", []) if c.get("relevant")}
    if 0 <= best < len(sheets) and best in ok:
        return cands[sheets[best][0]]
    return None


@register("stock")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    if not adapter.stock_providers():
        raise SkipTool("未配置 Pexels/Pixabay/Coverr key")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    W, H = ctx.get("size", (1080, 1920))
    aspect = "9:16" if H > W else "16:9"
    queries = [q for q in [spec.get("query")] + list(spec.get("alt_queries") or []) if q][:MAX_QUERIES]
    used = set(ctx.get("used_stock_urls", set()))
    log: list = []
    chosen = None
    for q in queries:
        items = [i for i in adapter.search_stock(q, max(2, int(duration)), aspect) if i["url"] not in used]
        if not items:
            continue
        items.sort(key=lambda i: abs(i["duration"] - duration * 1.5))
        cands = []
        for it in items[:PER_QUERY]:
            src = adapter.download_stock(it["url"], out_dir / "raw")
            if src:
                cands.append({**it, "path": src})
        if not cands:
            continue
        chosen = _pick(cands, spec, ctx, q, out_dir, log)
        if chosen:
            break
    (out_dir / "stock_check.json").write_text(json.dumps(log, ensure_ascii=False, indent=1), encoding="utf-8")
    if not chosen:
        raise RuntimeError(f"没有对题的素材（检索词：{queries}）" if log else f"素材搜索无结果：{queries}")
    ctx.setdefault("used_stock_urls", set()).add(chosen["url"])
    dim = float(spec.get("dim", 0.35))
    out = out_dir / "stock.mp4"
    vf = (f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
          f"zoompan=z='min(1+0.0008*on,1.08)':d=1:s={W}x{H}:fps=30,"
          f"eq=brightness={-dim * 0.25}:saturation=0.95,format=yuv420p")
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-stream_loop", "-1", "-i", chosen["path"],
                    "-t", f"{duration}", "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast",
                    "-crf", "18", str(out)], check=True)
    return out
