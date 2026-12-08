"""图文写稿：主题/素材 → carousel.json（经 codex exec）。

两种体裁：
  article  长文图文（小红书式）：封面 + 正文 blocks（自动分页）+ 结尾页（要点/提问/来源）
  gallery  图集轮播（抖音式）：封面 + 4~7 张大图配短文 + 结尾页

carousel.json:
  {kind, title, lang, style, genre,
   cover: {kicker, title, subtitle, image},
   blocks: [{type: h2|p|quote|list|stat|image, text, items[], value, image}]   # article
   slides: [{kicker, heading, text, image}]                                    # gallery
   summary: [..], question, hashtags: [..], sources: [{title, url, published}],
   words, read_min}
image: {source: none|ai|stock|frame|chart|diagram|code, prompt, query, t, spec, caption}
"""
from __future__ import annotations

import json
import math
import re
from pathlib import Path

from loguru import logger

from extensions import catalog, settings
from extensions.llm import codex

LANG_NAME = {"zh": "简体中文", "en": "English"}
KIND_NAME = {"article": "长文图文（一页页的文字图片，像小红书长文笔记）", "gallery": "图集轮播（大图配短文，像抖音图文）"}
TOOL_SOURCES = ("chart", "diagram", "code")
# 每种配图来源最多几张（生图约 1 分钟一张、耗 Codex 额度）
LIMITS = {"ai": 8, "chart": 3, "diagram": 3, "code": 2}

_IMG = {
    "type": "object", "additionalProperties": False,
    "required": ["source", "prompt", "query", "t", "spec_json", "caption"],
    "properties": {
        "source": {"type": "string"},
        "prompt": {"type": "string"},
        "query": {"type": "string"},
        "t": {"type": "number"},
        "spec_json": {"type": "string"},
        "caption": {"type": "string"},
    },
}


def _schema(kind: str) -> dict:
    s = lambda: {"type": "string"}  # noqa: E731
    arr = lambda it: {"type": "array", "items": it}  # noqa: E731
    obj = lambda props: {"type": "object", "additionalProperties": False,  # noqa: E731
                         "required": list(props), "properties": props}
    common = {
        "title": s(),
        "cover": obj({"kicker": s(), "title": s(), "subtitle": s(), "image": _IMG}),
        "summary": arr(s()),
        "question": s(),
        "hashtags": arr(s()),
        "sources": arr(obj({"title": s(), "url": s(), "published": s()})),
    }
    if kind == "article":
        common["blocks"] = arr(obj({"type": {"type": "string", "enum": ["h2", "p", "quote", "list", "stat", "image"]},
                                    "text": s(), "items": arr(s()), "value": s(), "image": _IMG}))
    else:
        common["slides"] = arr(obj({"kicker": s(), "heading": s(), "text": s(), "image": _IMG}))
    return obj(common)


def _fill(tpl: str, **kw) -> str:
    for k, v in kw.items():
        tpl = tpl.replace("{" + k + "}", str(v))
    return tpl


def image_sources(has_source: bool = False) -> list[str]:
    """本机可用的配图来源。"""
    from extensions import adapter
    from extensions.visuals.base import tool_ready
    out = []
    if has_source:
        out.append("frame")
    if adapter.photo_providers():
        out.append("stock")
    if tool_ready("ai_image")[0]:
        out.append("ai")
    out += [t for t in TOOL_SOURCES if tool_ready(t)[0]]
    return out


def _source_doc(srcs: list[str], lang: str) -> str:
    d = {
        "frame": '- "frame"：截取用户上传视频的一帧，t = 截图时间（秒，取场景表里的时间）。讲到原视频内容时优先用它。',
        "stock": '- "stock"：图库实拍照片，query = 英文检索词（2~4 个词，具体名词，如 "solar panel rooftop"）。适合真实场景、物品、地点。',
        "ai": '- "ai"：AI 生成插图，prompt = 英文画面描述（主体、场景、光线、构图、画风），画面里不要有文字。'
              "适合抽象概念、示意场景、图库搜不到的画面。",
        "chart": '- "chart"：数据图，spec_json = chart 的 visual_spec（序列化成字符串，kicker/heading 留空）。数字必须有出处。',
        "diagram": '- "diagram"：图解（流程/因果/结构/时间线），spec_json = diagram 的 visual_spec（序列化成字符串，kicker/heading 留空）。',
        "code": '- "code"：代码截图，spec_json = code 的 visual_spec（序列化成字符串，kicker/heading 留空）。',
    }
    return "\n".join(d[s] for s in srcs)


def _kind_rule(kind: str, lang: str, srcs: list[str]) -> str:
    pics = "、".join(s for s in srcs if s in ("frame", "stock", "ai")) or "无"
    if kind == "article":
        n = "1200–2200 字（不要少于 1200 字）" if lang == "zh" else "500–900 words (at least 500)"
        para = "60–160 字" if lang == "zh" else "30–80 words"
        return (
            "读者在手机上一页页滑着看，每页是一张 3:4 图片，正文会自动排版分页。\n"
            "- cover：kicker 栏目小标签（≤ 8 字）；title 封面大标题（≤ 22 字，点明看点）；subtitle 导语（≤ 30 字）；"
            "image 封面配图（尽量要有，用实拍/截图/插图）。\n"
            f"- blocks 是正文，总字数 {n}（不含图注），按顺序排：\n"
            "  · 开头 1~2 段 p 直接进入主题，不要“大家好/今天我们来聊”。\n"
            "  · 分 3~6 个小节，每节以 h2 开头（text ≤ 16 字，像小标题，不要编号）。\n"
            f"  · p：一段 {para}，一个意思一段，短句为主，读起来顺。\n"
            "  · quote：金句/引语（text ≤ 40 字），全文 1~2 个。\n"
            "  · list：items 3~5 条（每条 ≤ 30 字），text 可写一句引导语或留空。\n"
            "  · stat：value 是一个醒目的数字（如 \"42%\" \"3 倍\" \"1.2 亿\"），text 是说明（≤ 24 字）；只用有出处的数字。\n"
            f"  · image：在相关段落后插 2~4 张配图（可用来源：{', '.join(srcs) or '无，则不要 image 块'}）。\n"
            "  · 不用的字段填空串 / 空数组。\n"
            "- summary：3 条全文要点（每条 ≤ 30 字），放在结尾页。"
        )
    head = "≤ 14 字" if lang == "zh" else "≤ 8 words"
    text = "≤ 60 字" if lang == "zh" else "≤ 30 words"
    return (
        "读者左右滑动一张张竖版大图，每张图上有一句标题和一小段文字，图是主角、文字是点睛。\n"
        "- cover：kicker 小标签（≤ 8 字）；title 封面大字（≤ 16 字，制造好奇或点明看点）；subtitle 一句补充（≤ 24 字）；"
        "image 封面图（必须有，选最有冲击力的画面）。\n"
        f"- slides：4~7 张，按叙事顺序（起因 → 经过 → 关键点 → 结果/启示），每张：kicker 小标签（≤ 8 字，可空）、"
        f"heading 标题（{head}）、text 补充（{text}，可空）、image 配图（必须有，优先用 {pics}）。\n"
        "- 每张图讲一个点，图和字要对得上；相邻两张不要用同一种画面。\n"
        "- summary：2~3 条要点（每条 ≤ 24 字），放在结尾页。"
    )


def build_prompt(topic: str, kind: str, style: dict, lang: str, genre: str | None = None,
                 research: dict | None = None, source: str | None = None, srcs: list[str] | None = None) -> str:
    from extensions.director.storyboard import tool_specs
    srcs = srcs if srcs is not None else image_sources(bool(source))
    tools = [t for t in srcs if t in TOOL_SOURCES]
    research_rule = ""
    if research:
        research_rule = ("\n只允许使用下面“事实清单”中的事实，清单没有的不要写；sources 照抄清单来源。\n"
                         "```json\n" + json.dumps(research, ensure_ascii=False)[:6000] + "\n```")
    source_rule = ""
    if source:
        # 复用视频分镜的素材说明，只取场景表 + 转写
        body = source.split("场景表（时间单位：秒）：", 1)[-1]
        source_rule = ("7. 用户上传了一段视频，这是最重要的素材。正文内容围绕视频展开，配图多用 frame（截取视频画面），"
                       "t 取下表场景里最能说明问题的时刻。\n   场景表（时间单位：秒）：" + body)
    pb = catalog.playbook(genre) if genre else None
    return _fill(
        (settings.PROMPT_DIR / "carousel.md").read_text(encoding="utf-8"),
        kind_name=KIND_NAME[kind], kind=kind, topic=topic, lang_name=LANG_NAME.get(lang, lang),
        kind_rule=_kind_rule(kind, lang, srcs) + (f"\n- 内容类型：{pb['name']}（{pb.get('description', '')}）" if pb else ""),
        style_id=style["id"], style_brief=style.get("description", ""),
        image_sources=_source_doc(srcs, lang) or "（本机没有可用的配图来源，source 一律填 none）",
        tool_specs=("各数据/图解来源的 spec 格式：\n" + tool_specs(tools)) if tools else "",
        research_rule=research_rule, tags_n="5~8", source_rule=source_rule)


def _norm_image(img: dict | None, allowed: list[str], used: dict, need: bool = False) -> dict:
    img = dict(img or {})
    src = (img.get("source") or "none").strip().lower()
    raw = img.pop("spec_json", "") or ""
    spec = {}
    if src in TOOL_SOURCES:
        try:
            spec = json.loads(raw) if raw.strip() else {}
        except json.JSONDecodeError:
            logger.warning(f"[carousel] {src} spec_json 解析失败")
            src = "none"
        for k in ("kicker", "heading", "highlight"):  # 图里不要标题，标题由页面排版
            spec.pop(k, None)
    if src != "none" and (src not in allowed or used.get(src, 0) >= LIMITS.get(src, 99)):
        # 不可用 / 超额：有画面描述时退到 ai / stock，否则不要图
        alt = [a for a in ("ai", "stock") if a in allowed and used.get(a, 0) < LIMITS.get(a, 99)]
        if src in ("ai", "stock") and alt:
            src = alt[0]
        elif need and alt:
            src = alt[0]
        else:
            src = "none"
    if src == "ai" and not (img.get("prompt") or "").strip():
        img["prompt"] = img.get("query") or img.get("caption") or ""
    if src == "stock" and not (img.get("query") or "").strip():
        src = "ai" if "ai" in allowed and img.get("prompt") else "none"
    if src != "none":
        used[src] = used.get(src, 0) + 1
    return {"source": src, "prompt": (img.get("prompt") or "").strip(), "query": (img.get("query") or "").strip(),
            "t": float(img.get("t") or 0), "spec": spec, "caption": (img.get("caption") or "").strip()}


def text_of(c: dict) -> str:
    """正文纯文本（用于字数统计、发布文案）。"""
    parts = []
    if c.get("kind") == "article":
        for b in c.get("blocks", []):
            if b["type"] == "image":
                continue
            parts += [b.get("value") or "", b.get("text") or ""] + list(b.get("items") or [])
    else:
        for s in c.get("slides", []):
            parts += [s.get("heading") or "", s.get("text") or ""]
    return "\n".join(re.sub(r"\[\[|\]\]", "", p) for p in parts if p)


def count_words(text: str, lang: str = "zh") -> int:
    if lang == "en":
        return len(re.findall(r"[A-Za-z0-9][\w'’.-]*", text))
    cjk = len(re.findall(r"[㐀-鿿]", text))
    latin = len(re.findall(r"[A-Za-z0-9][\w'’.%-]*", text))
    return cjk + latin


def read_minutes(words: int, lang: str = "zh") -> int:
    return max(1, math.ceil(words / (400 if lang != "en" else 200)))


def normalize(c: dict, kind: str, allowed: list[str]) -> dict:
    used: dict[str, int] = {}
    c["kind"] = kind
    c["cover"]["image"] = _norm_image(c["cover"].get("image"), allowed, used, need=kind == "gallery")
    if kind == "article":
        blocks = []
        for b in c.get("blocks", []):
            b["image"] = _norm_image(b.get("image"), allowed, used) if b["type"] == "image" else None
            if b["type"] == "image" and b["image"]["source"] == "none":
                continue
            if b["type"] == "list" and not b.get("items"):
                b["type"] = "p"
            if b["type"] in ("p", "h2", "quote") and not (b.get("text") or "").strip():
                continue
            blocks.append({k: b.get(k) for k in ("type", "text", "items", "value", "image")})
        c["blocks"] = blocks
        c.pop("slides", None)
    else:
        for s in c.get("slides", []):
            s["image"] = _norm_image(s.get("image"), allowed, used, need=True)
        c.pop("blocks", None)
    c["hashtags"] = [re.sub(r"^#+", "", h).strip() for h in c.get("hashtags", []) if h.strip()]
    c["words"] = count_words(text_of(c), c.get("lang", "zh"))
    c["read_min"] = read_minutes(c["words"], c.get("lang", "zh"))
    return c


def generate(topic: str, kind: str = "article", style_id: str | None = None, lang: str = "zh",
             genre: str | None = None, log_dir: Path | None = None, research: dict | None = None,
             source: str | None = None) -> dict:
    if kind not in KIND_NAME:
        raise ValueError(f"未知图文体裁：{kind}")
    style = catalog.style(style_id or "editorial")
    srcs = image_sources(bool(source))
    prompt = build_prompt(topic, kind, style, lang, genre, research, source, srcs)
    c = codex.run_json(prompt, _schema(kind), effort="medium", log_dir=log_dir, tag=f"carousel_{kind}")
    c.update(lang=lang, style=style["id"], genre=genre or "")
    return normalize(c, kind, srcs)
