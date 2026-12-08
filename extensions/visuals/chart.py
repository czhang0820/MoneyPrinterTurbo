"""chart：HyperFrames + GSAP 动画图表（柱状 / 横向排行 / 折线 / 环形），配色跟随风格。

visual_spec:
  kicker / heading / highlight   顶部文字
  note: 数据来源（小字）
  chart:
    type: bar | hbar | line | donut
    labels: [类别或时间]
    values: [数值]                          bar / hbar / donut / 单条 line
    series: [{name, values}]                多条 line（最多 3 条）
    unit: 单位后缀（如 "%"、"亿"）
    focus: 要强调的下标（可选）
    decimals: 小数位（可选）
"""
from __future__ import annotations

import json
from pathlib import Path

from extensions.visuals.base import register
from renderers.hyperframes import hf

TYPES = {"bar", "hbar", "line", "donut", "pie", "column", "rank"}


def normalize(c: dict) -> dict:
    c = dict(c or {})
    t = str(c.get("type", "bar")).lower()
    c["type"] = {"pie": "donut", "column": "bar", "rank": "hbar"}.get(t, t)
    if c["type"] not in ("bar", "hbar", "line", "donut"):
        raise ValueError(f"不支持的图表类型：{t}")
    vals = c.get("values")
    if not vals and c.get("series"):
        vals = c["series"][0].get("values", [])
    try:
        c["values"] = [float(v) for v in (vals or [])]
        c["series"] = [{"name": str(s.get("name", "")), "values": [float(v) for v in s.get("values", [])]}
                       for s in (c.get("series") or [])][:3]
    except (TypeError, ValueError) as e:
        raise ValueError(f"图表数值无效：{e}")
    if not c["values"]:
        raise ValueError("图表没有数据")
    n = len(c["values"])
    labels = [str(x) for x in (c.get("labels") or [])][:n]
    c["labels"] = labels + [""] * (n - len(labels))
    if c["type"] == "hbar":
        c["values"], c["labels"] = c["values"][:7], c["labels"][:7]
    elif c["type"] == "donut":
        c["values"], c["labels"] = c["values"][:5], c["labels"][:5]
    else:
        c["values"], c["labels"] = c["values"][:8], c["labels"][:8]
    c["unit"] = str(c.get("unit") or "")
    if c.get("focus") is not None:
        try:
            c["focus"] = int(c["focus"])
        except (TypeError, ValueError):
            c.pop("focus")
    return c


@register("chart")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    c = normalize(spec.get("chart") or {k: spec[k] for k in ("type", "labels", "values", "series", "unit", "focus")
                                         if k in spec})
    out_dir = Path(out_dir)
    W, H = ctx.get("size", (1080, 1920))
    return hf.render_panel("chart.html.j2", spec, style, duration, out_dir / "proj", out_dir / "chart.mp4",
                           W=W, H=H, quality=ctx.get("quality", "standard"),
                           chart_json=json.dumps(c, ensure_ascii=False))
