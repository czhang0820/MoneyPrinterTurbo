"""按一句「修改意见」让 Codex 改分镜 / 图文稿（原来的写作要求 + 当前稿 + 意见 → 完整新稿）。

改之前把当前稿存进 versions/，可以撤销。
"""
from __future__ import annotations

import copy
import json
import shutil
from datetime import datetime
from pathlib import Path

from extensions import catalog, settings
from extensions.llm import codex

TAIL = """

## 当前稿件（JSON，visual_spec / spec 已按输出格式写成 *_json 字符串）
```json
{current}
```

## 修改意见（来自作者，优先级最高）
{feedback}

## 本次任务
在「当前稿件」的基础上按「修改意见」修改，输出修改后的**完整**稿件 JSON（格式同上方要求）。
- 意见没提到的部分尽量保持原样（文字、顺序、画面设计都不要无故改动）。
- 意见和上面的硬性要求冲突时，以意见为准，但仍须是合法的 JSON。
"""


def _for_prompt(obj):
    """把对象形式的 visual_spec / spec 转回提示词里约定的 *_json 字符串。"""
    if isinstance(obj, list):
        return [_for_prompt(x) for x in obj]
    if not isinstance(obj, dict):
        return obj
    out = {}
    for k, v in obj.items():
        if k == "visual_spec":
            out["visual_spec_json"] = json.dumps(v or {}, ensure_ascii=False)
        elif k == "spec" and isinstance(v, dict):
            out["spec_json"] = json.dumps(v, ensure_ascii=False)
        elif k in ("file", "words", "read_min", "kind", "genre", "style", "lang", "cast"):
            continue
        else:
            out[k] = _for_prompt(v)
    return out


def _backup(job, name: str) -> None:
    src = job.dir / name
    if not src.exists():
        return
    d = job.dir / "versions"
    d.mkdir(exist_ok=True)
    shutil.copy2(src, d / f"{Path(name).stem}_{datetime.now().strftime('%Y%m%d-%H%M%S')}.json")


def versions(job, kind: str) -> list[Path]:
    d = job.dir / "versions"
    return sorted(d.glob(f"{kind}_*.json")) if d.exists() else []


def undo(job, kind: str) -> bool:
    """恢复到上一版（storyboard / carousel）。"""
    vs = versions(job, kind)
    if not vs:
        return False
    shutil.copy2(vs[-1], job.dir / f"{kind}.json")
    vs[-1].unlink()
    return True


def storyboard(job, feedback: str) -> dict:
    from extensions.director import research as rmod
    from extensions.director import storyboard as sbm
    st, sb = job.state, job.storyboard
    if not sb:
        raise RuntimeError("还没有分镜")
    material, res, src = job._material()
    pb = catalog.playbook(st.get("genre") or sb.get("genre") or "knowledge_card")
    sty = catalog.style(st.get("style") or sb.get("style") or pb.get("default_style"))
    lang, cast = st.get("lang", "zh"), st.get("cast") or None
    dur = st.get("duration_target") or None
    prompt = sbm.build_prompt(material, pb, sty, lang, None, rmod.for_prompt(res) if res else None, cast, src, dur)
    prompt += TAIL.format(current=json.dumps(_for_prompt(copy.deepcopy(sb)), ensure_ascii=False, indent=1),
                          feedback=feedback.strip())
    schema = json.loads((settings.SCHEMA_DIR / "storyboard.schema.json").read_text(encoding="utf-8"))
    new = sbm.run(prompt, schema, pb, lang, dur, job.logs, "revise_storyboard")
    new["genre"], new["style"], new["lang"] = pb["id"], sty["id"], lang
    if cast:
        new["cast"] = cast
    has_src = bool(src)
    new = sbm.normalize(new, sbm.usable_tools(pb, cast, has_src))
    if res:
        new = rmod.ensure_source_card(new, res, lang)
    _backup(job, "storyboard.json")
    job.save_storyboard(new)
    job.update(title=new.get("title") or st.get("title"))
    _log(job, "storyboard", feedback)
    return new


def carousel(job, feedback: str) -> dict:
    from extensions.carousel import writer
    from extensions.director import research as rmod
    st, c = job.state, job.carousel
    if not c:
        raise RuntimeError("还没有图文稿")
    material, res, src = job._material()
    kind = c.get("kind") or job.carousel_opts()[0]
    lang = c.get("lang") or st.get("lang", "zh")
    srcs = writer.image_sources(bool(src))
    prompt = writer.build_prompt(material, kind, job.style(), lang, st.get("genre"),
                                 rmod.for_prompt(res) if res else None, src, srcs)
    prompt += TAIL.format(current=json.dumps(_for_prompt(copy.deepcopy(c)), ensure_ascii=False, indent=1),
                          feedback=feedback.strip())
    new = codex.run_json(prompt, writer._schema(kind), effort="medium", log_dir=job.logs, tag="revise_carousel")
    new.update(lang=lang, style=job.style()["id"], genre=st.get("genre") or "")
    new = writer.normalize(new, kind, srcs)
    _backup(job, "carousel.json")
    job.save_carousel(new)
    job.update(carousel_title=new.get("title"))
    _log(job, "carousel", feedback)
    return new


def _log(job, kind: str, feedback: str) -> None:
    hist = list(job.state.get("revisions") or [])
    hist.append({"kind": kind, "feedback": feedback.strip()[:500], "at": datetime.now().isoformat(timespec="seconds")})
    job.update(revisions=hist[-30:])
