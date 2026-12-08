"""图文发布草稿：小红书 / 抖音图文的标题、正文、话题（封面就是第 1 页，不另做）。

输出 storage/ext/<任务>/carousel/drafts.json 与 图文发布草稿.md。
"""
from __future__ import annotations

import hashlib
import json
from pathlib import Path

from extensions import catalog
from extensions.carousel import writer

PLATFORMS = ("xiaohongshu", "douyin")

PROMPT = """你是图文笔记运营。下面是一组已经做好的图文（共 {pages} 张图片，{kind}），请为每个平台写发布草稿（图片之外的标题、正文、话题）。

## 图文信息
标题：{title}
封面：{cover}
编辑给的话题：{hashtags}
类型：{genre}
图片上的全部文字：
{text}
{sources}

## 平台要求
{rules}

## 通用要求
1. 只能使用图片文字和资料来源里已有的信息，不要编造数据、人名、结论。
2. 正文是配合图片发的文字：交代看点、补充一两句图片里没展开的话，不要把图片文字整段照抄；结尾一句提问引导评论。
3. 不同平台的文案要按平台习惯重写，不要互相照抄。
4. tags 不带 #，不要重复，数量按平台要求。
5. cover_text / cover_subtext / category 填空字符串（图文封面已经做好）。
6. 不要写“点赞关注”“一键三连”这类求互动的话。

只输出 JSON。
"""


def _out(job) -> Path:
    return job.dir / "carousel"


def make(job, force: bool = False) -> dict:
    from extensions import publish as pub
    from extensions.llm import codex
    c = job.carousel
    if not c:
        raise RuntimeError("还没有图文稿")
    info = job.state.get("carousel") or {}
    cfg = pub.load_config()
    pcfg = {k: v for k, v in cfg.get("platforms", {}).items() if k in PLATFORMS and v.get("enabled", True)}
    if not pcfg:
        raise RuntimeError("小红书 / 抖音都没有启用（见 extensions/publish/platforms.yaml）")
    out = _out(job)
    out.mkdir(parents=True, exist_ok=True)
    text = writer.text_of(c)
    key = hashlib.md5(json.dumps([text, c.get("title"), c.get("sources"), pcfg], ensure_ascii=False,
                                 sort_keys=True).encode()).hexdigest()[:12]
    old = pub._rj(out / "drafts.json", {}) or {}
    if not force and old.get("key") == key:
        drafts = old["platforms"]
    else:
        srcs = c.get("sources") or []
        prompt = PROMPT.format(
            pages=info.get("pages") or "若干", kind="长文图文" if c.get("kind") == "article" else "图集轮播",
            title=c.get("title", ""), cover=c["cover"].get("title", ""), hashtags="、".join(c.get("hashtags") or []),
            genre=catalog.playbook(c.get("genre") or "knowledge_card")["name"], text=text[:6000],
            sources=("资料来源：\n" + "\n".join(f"- {s.get('title', '')} {s.get('url', '')}" for s in srcs)) if srcs else "",
            rules=pub._rules(pcfg))
        res = codex.run_json(prompt, pub._schema(list(pcfg)), effort="low", log_dir=job.logs, tag="carousel_copy")
        got = {d["id"]: d for d in res["platforms"]}
        drafts = [pub._clean(pid, p, got[pid], 0) for pid, p in pcfg.items() if pid in got]
    res = {"key": key, "task_id": job.id, "pages": info.get("files") or [], "zip": info.get("zip", ""), "platforms": drafts}
    (out / "drafts.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "图文发布草稿.md").write_text(_markdown(job, c, info, drafts), encoding="utf-8")
    return res


def _markdown(job, c: dict, info: dict, drafts: list[dict]) -> str:
    out = [f"# 图文发布草稿：{c.get('title', job.id)}", "",
           f"- 图片：{len(info.get('files') or [])} 张（{info.get('size', '')}），目录 `carousel/pages/`，打包 `{Path(info.get('zip') or '').name}`",
           f"- 全文约 {c.get('words', 0)} 字，阅读约 {c.get('read_min', 1)} 分钟", ""]
    for d in drafts:
        out += [f"## {d['name']}", ""]
        if d["title"]:
            out += ["**标题**", "```", d["title"], "```"]
        out += ["**正文**", "```", d["description"] + "\n\n" + " ".join(f"#{t}" for t in d["tags"]), "```"]
        if d.get("notes"):
            out += ["", "> 注意：" + "；".join(d["notes"])]
        out.append("")
    return "\n".join(out)
