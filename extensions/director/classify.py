"""内容类型与风格判断（带置信度，界面允许手动修改）。"""
from __future__ import annotations

import json
from pathlib import Path

from extensions import catalog, settings
from extensions.llm import codex


def _fill(tpl: str, **kw) -> str:
    for k, v in kw.items():
        tpl = tpl.replace("{" + k + "}", str(v))
    return tpl


def classify(content: str, source_kind: str = "text", log_dir: Path | None = None) -> dict:
    pbs, sts = catalog.playbooks(), catalog.styles()
    pb_txt = "\n".join(
        f"- {p['id']}（{p['name']}）：{p.get('description', '')}；适用：{p.get('classify_hint', '')}；"
        f"默认风格 {p.get('default_style')}，备选 {p.get('alt_styles', [])}" for p in pbs.values())
    st_txt = "\n".join(f"- {s['id']}（{s['name']}）：{s.get('description', '')}" for s in sts.values())
    prompt = _fill((settings.PROMPT_DIR / "classify.md").read_text(encoding="utf-8"),
                   source_kind=source_kind, content=content[:8000], playbooks=pb_txt, styles=st_txt)
    schema = json.loads((settings.SCHEMA_DIR / "classify.schema.json").read_text(encoding="utf-8"))
    res = codex.run_json(prompt, schema, effort="low", log_dir=log_dir, tag="classify")
    # 兜底：非法 id 回退
    if res["genre"] not in pbs:
        res["genre"] = "knowledge_card"
        res["genre_confidence"] = 0.0
    if res["style"] not in sts:
        res["style"] = pbs[res["genre"]].get("default_style", "quote_card")
        res["style_confidence"] = 0.0
    res["candidates"] = [c for c in res["candidates"] if c["genre"] in pbs]
    res["candidates"].sort(key=lambda c: -c["confidence"])
    return res
