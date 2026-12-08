"""motion：HyperFrames 渲染标题卡 / 知识卡 / 金句 / 数据卡 / 片尾卡。

visual_spec:
  layout: hook | title | card | points | quote | stat | end
  kicker: 小标题（可选）
  heading: 主文字
  body: 补充说明（可选）
  items: [要点...]（points 用）
  stat / unit: 大数字与单位（stat 用）
  highlight: [需要强调色的关键词]
  cta: 片尾按钮文字（end 用）
"""
from __future__ import annotations

from pathlib import Path

from extensions.visuals.base import register
from renderers.hyperframes import hf


@register("motion")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    out_dir = Path(out_dir)
    if not (spec.get("heading") or spec.get("items") or spec.get("stat")):
        raise ValueError("motion spec 缺少 heading/items/stat")
    W, H = ctx.get("size", (1080, 1920))
    return hf.render_card(spec, style, duration, out_dir / "proj", out_dir / "motion.mp4",
                          W=W, H=H, quality=ctx.get("quality", "standard"))
