"""风格预览样片：用固定示例卡片渲染某个风格，输出 mp4 + png 到 storage/ext/_previews/<style_id>/。"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from extensions import catalog, settings
from renderers.hyperframes import hf

SAMPLE = {
    "layout": "points", "kicker": "示例", "heading": "风格预览：3 个要点",
    "items": ["第一条：结论先行", "第二条：用例子解释", "第三条：一句话收尾"],
    "highlight": ["结论先行", "例子", "收尾"],
}


def preview(style_id: str, spec: dict | None = None, duration: float = 3.0, force: bool = False) -> dict:
    st = catalog.style(style_id)
    spec = spec or SAMPLE
    key = hashlib.md5(json.dumps([st, spec, duration], ensure_ascii=False, sort_keys=True,
                                 default=str).encode()).hexdigest()[:10]
    d = settings.STORAGE / "_previews" / style_id
    mp4, png = d / f"{key}.mp4", d / f"{key}.png"
    if force or not mp4.exists():
        hf.render_card(spec, st, duration, d / "proj", mp4, quality="draft")
        hf.first_frame(mp4, png, at=duration - 0.3)
    return {"mp4": str(mp4), "png": str(png)}
