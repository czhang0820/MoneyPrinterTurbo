"""各平台发布草稿：文案（标题/描述/话题/分区）+ 封面 + 字幕，整理到 storage/ext/<任务>/publish/。只生成草稿，不上传。

规则在 extensions/publish/platforms.yaml（字数上限、标签数、封面比例、语言、写法要求）。
输出：
  publish/drafts.json          全部平台的结构化草稿（界面读取）
  publish/发布草稿.md           按平台整理、可直接复制粘贴的文案
  publish/covers/<平台>_<比例>.png
  publish/subtitles/zh.srt、en.srt
用法：python -m extensions.publish <任务id> [--force] [--only douyin,youtube]
"""
from __future__ import annotations

import argparse
import hashlib
import html
import json
import re
import shutil
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import yaml
from loguru import logger

from extensions import catalog, settings

CFG_FILE = Path(__file__).with_name("platforms.yaml")
RATIOS = {"9x16": (1080, 1920), "3x4": (1080, 1440), "16x9": (1920, 1080)}
# 做封面底图的镜头工具（优先级从高到低）：有人物/实景/立体感的画面更抓眼
COVER_TOOLS = [["duo", "solo"], ["source", "stock", "ai_image", "scene3d", "machine", "webpage"], ["math", "diagram", "chart", "code"]]
LANG_NAME = {"zh": "简体中文", "en": "English"}


def load_config() -> dict:
    return yaml.safe_load(CFG_FILE.read_text(encoding="utf-8"))


def _rj(p: Path, default=None):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return default


# ---------------- 文案 ----------------

PROMPT = """你是短视频运营。下面是一条已经做好的竖屏短视频（时长 {dur:.0f} 秒），请为每个平台写发布草稿。

## 视频信息
视频标题：{title}
视频封面字：{cover}
导演给的话题：{hashtags}
类型：{genre}
完整口播（视频里说的每一句话）：
{transcript}
{sources}

## 平台要求
{rules}

## 通用要求
1. 只能使用口播和资料来源里已有的信息，不要编造数据、人名、结论；口播没说的不要写成事实。
2. 每个平台用它要求的语言写（zh = 简体中文，en = 自然地道的英文，不要逐字直译中文）。
3. 不同平台的文案要按平台习惯重写，不要互相照抄。
4. tags 不带 #，不要重复，数量按平台要求；中文平台用中文话题，英文平台用英文话题。
5. cover_text：封面大字，中文 ≤ 12 字、英文 ≤ 6 个词，比视频标题更抓眼（问句/反差/数字）；
   用 [[ ]] 包住 1 个最关键的词（会显示成强调色），如“彩虹其实是[[圆]]的？”。
   cover_subtext：封面小字（可空），中文 ≤ 14 字、英文 ≤ 8 个词。
6. title_max 为 0 的平台 title 填空字符串；不需要分区的平台 category 填空字符串；需要分区的填一个最合适的分区名（如“知识 > 科学科普”）。
7. 不要写“点赞关注”“一键三连”这类求互动的话；可以用一个具体问题引导评论。

只输出 JSON。
"""

SUB_PROMPT = """把下面的中文字幕逐行翻译成自然、简洁的英文字幕（给海外观众看）。
要求：输出行数必须和输入完全相同（{n} 行），第 i 行对应第 i 行；每行尽量 ≤ 42 个字符；
一句话被拆在两行时，英文也按意思自然拆开；人名/称呼按意思译（如“姐姐”→ "Sis"）。
视频主题：{title}

字幕：
{lines}

只输出 JSON：{{"lines": ["...", ...]}}
"""


def _schema(ids: list[str]) -> dict:
    item = {"type": "object", "additionalProperties": False,
            "required": ["id", "title", "description", "tags", "cover_text", "cover_subtext", "category"],
            "properties": {"id": {"type": "string", "enum": ids}, "title": {"type": "string"},
                           "description": {"type": "string"}, "tags": {"type": "array", "items": {"type": "string"}},
                           "cover_text": {"type": "string"}, "cover_subtext": {"type": "string"},
                           "category": {"type": "string"}}}
    return {"type": "object", "additionalProperties": False, "required": ["platforms"],
            "properties": {"platforms": {"type": "array", "items": item}}}


def _transcript(job) -> str:
    sb = job.storyboard or {}
    names = {}
    if sb.get("cast"):
        from extensions.characters import rig
        names = {k: v.get("name", k) for k, v in rig.load(sb["cast"])["characters"].items()}
    out = []
    for s in sb.get("segments", []):
        who = names.get(s.get("speaker") or "", "")
        out.append(f"{who + '：' if who else ''}{s.get('narration', '').strip()}")
    return "\n".join(out)


def _rules(pcfg: dict) -> str:
    out = []
    for pid, p in pcfg.items():
        lo, hi = (p.get("tags") or [3, 5])[:2]
        out.append(f"- id={pid}（{p['name']}）：lang={p.get('lang', 'zh')}；title_max={p.get('title_max', 30)}；"
                   f"description 最多 {p.get('description_max', 300)} 字符；tags {lo}~{hi} 个"
                   + (f"（每个 ≤ {p['tag_max_chars']} 字）" if p.get("tag_max_chars") else "")
                   + ("；需要建议分区 category" if p.get("category") else "")
                   + f"\n  写法：{(p.get('guide') or '').strip()}")
    return "\n".join(out)


def _cut(text: str, n: int) -> str:
    """截到 n 个字符以内，尽量在标点/空格处断开。"""
    text = (text or "").strip()
    if n <= 0 or len(text) <= n:
        return text
    cut = text[:n]
    m = max(cut.rfind(c) for c in "，。！？,.!? ")
    return (cut[:m] if m >= n * 0.6 else cut).rstrip("，,、 ")


def _clean(pid: str, p: dict, d: dict, dur: float) -> dict:
    notes = []
    title, desc = d["title"].strip(), d["description"].strip()
    if p.get("title_max", 30) and len(title) > p["title_max"]:
        notes.append(f"标题超长（{len(title)}>{p['title_max']}），已截断")
        title = _cut(title, p["title_max"])
    if pid == "youtube" and "#shorts" not in (title + desc).lower():
        title = _cut(title, p.get("title_max", 100) - 8) + " #Shorts" if p.get("title_max") else title
    if len(desc) > p.get("description_max", 300):
        notes.append(f"描述超长（{len(desc)}>{p['description_max']}），已截断")
        desc = _cut(desc, p["description_max"])
    lo, hi = (p.get("tags") or [3, 5])[:2]
    tags, seen = [], set()
    for t in d.get("tags", []):
        t = re.sub(r"^#+|#+$", "", str(t)).strip()
        if p.get("tag_max_chars"):
            t = t[: p["tag_max_chars"]]
        if t and t.lower() not in seen:
            seen.add(t.lower())
            tags.append(t)
    if len(tags) < lo:
        notes.append(f"话题只有 {len(tags)} 个（建议 ≥ {lo}）")
    tags = tags[:hi]
    if pid == "youtube" and dur > 180:
        notes.append(f"时长 {dur:.0f}s 超过 Shorts 上限 180s，会按普通视频发布")
    return {"id": pid, "name": p["name"], "lang": p.get("lang", "zh"), "title": title, "description": desc,
            "tags": tags, "cover_text": d["cover_text"].strip(), "cover_subtext": d["cover_subtext"].strip(),
            "category": d.get("category", "").strip() if p.get("category") else "", "notes": notes}


def write_copy(job, pcfg: dict, log_dir: Path) -> list[dict]:
    from extensions.llm import codex
    sb = job.storyboard or {}
    st = job.state
    srcs = sb.get("sources") or []
    sources = ("资料来源：\n" + "\n".join(f"- {s.get('title', '')} {s.get('url', '')}" for s in srcs)) if srcs else ""
    prompt = PROMPT.format(dur=float(st.get("duration") or 0), title=sb.get("title", ""), cover=sb.get("cover_text", ""),
                           hashtags="、".join(sb.get("hashtags") or []), genre=catalog.playbook(sb.get("genre") or "knowledge_card")["name"],
                           transcript=_transcript(job), sources=sources, rules=_rules(pcfg))
    res = codex.run_json(prompt, _schema(list(pcfg)), effort="low", log_dir=log_dir, tag="publish_copy")
    got = {d["id"]: d for d in res["platforms"]}
    missing = [pid for pid in pcfg if pid not in got]
    if missing:
        raise RuntimeError(f"文案缺少平台：{missing}")
    dur = float(st.get("duration") or 0)
    return [_clean(pid, p, got[pid], dur) for pid, p in pcfg.items()]


# ---------------- 字幕 ----------------

def _ts(t: float) -> str:
    ms = int(round(max(0.0, t) * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def _srt(groups: list[dict], lines: list[str]) -> str:
    return "\n".join(f"{i + 1}\n{_ts(g['start'])} --> {_ts(g['end'])}\n{t}\n" for i, (g, t) in enumerate(zip(groups, lines)))


def caption_lines(job) -> tuple[list[dict], list[str]]:
    from renderers.hyperframes import hf
    words = _rj(job.dir / "audio" / "words.json", [])
    c = job.style().get("captions") or {}
    W = job.size()[0]
    hard = max(6, int((W - 140) // (float(c.get("font_size", 62)) + 2)))
    groups = hf.caption_groups(words, min(int(c.get("max_chars", 12)), hard), hard_max=hard)
    lines = [html.unescape("".join(w["text"] for w in g["words"]) if job.state.get("lang", "zh") == "zh"
                           else " ".join(w["text"] for w in g["words"])) for g in groups]
    return groups, lines


def write_subtitles(job, langs: list[str], out: Path, log_dir: Path) -> dict:
    from extensions.llm import codex
    out.mkdir(parents=True, exist_ok=True)
    groups, lines = caption_lines(job)
    src = job.state.get("lang", "zh")
    res = {}
    if not groups:
        return res
    (out / f"{src}.srt").write_text(_srt(groups, lines), encoding="utf-8")
    res[src] = str(out / f"{src}.srt")
    for lang in langs:
        if lang == src or lang != "en":
            continue
        schema = {"type": "object", "additionalProperties": False, "required": ["lines"],
                  "properties": {"lines": {"type": "array", "items": {"type": "string"}}}}
        prompt = SUB_PROMPT.format(n=len(lines), title=(job.storyboard or {}).get("title", ""),
                                   lines="\n".join(f"{i + 1}. {t}" for i, t in enumerate(lines)))
        for attempt in range(2):
            r = codex.run_json(prompt, schema, effort="low", log_dir=log_dir, tag=f"publish_sub_{lang}")
            en = [re.sub(r"^\d+\.\s*", "", t).strip() for t in r["lines"]]
            if len(en) == len(lines):
                (out / f"{lang}.srt").write_text(_srt(groups, en), encoding="utf-8")
                res[lang] = str(out / f"{lang}.srt")
                break
            prompt += f"\n\n上次输出了 {len(en)} 行，必须正好 {len(lines)} 行。"
        else:
            logger.warning(f"[publish] {lang} 字幕行数对不上，已跳过")
    return res


# ---------------- 封面 ----------------

def pick_frame(job) -> tuple[Path, dict] | tuple[None, None]:
    """选一帧做封面底图：镜头画面的抽帧（不含字幕），按工具优先级 + 越靠前越好。返回 (图, 该镜分镜)。"""
    segs = (job.storyboard or {}).get("segments", [])
    cands = [((t.get("visual") or {}), segs[i] if i < len(segs) else {}) for i, t in enumerate(job.timeline)]
    cands = [(v, s) for v, s in cands if v.get("first_frame") and Path(v["first_frame"]).exists()]
    for group in COVER_TOOLS:
        for v, s in cands:
            if v.get("tool") in group:
                return Path(v["first_frame"]), s
    if cands:
        return Path(cands[0][0]["first_frame"]), cands[0][1]
    cov = job.dir / "cover.png"
    return (cov, {}) if cov.exists() else (None, None)


def _salient_box(im, margin: float = 0.07) -> tuple[int, int, int, int] | None:
    """真正画了东西的区域（偏深或颜色鲜艳的像素），忽略浅色底、渐变、卡片留白。太小或几乎全图时返回 None。"""
    import numpy as np
    a = np.asarray(im.convert("RGB")).astype(np.int32)
    mx, mn = a.max(axis=2), a.min(axis=2)
    luma = (a[..., 0] * 299 + a[..., 1] * 587 + a[..., 2] * 114) // 1000
    sat = (mx - mn) / np.maximum(mx, 1)
    mask = (luma < 170) | ((sat > 0.35) & (luma < 235))
    h, w = mask.shape
    cols = np.where(mask.sum(axis=0) > h * 0.01)[0]
    rows = np.where(mask.sum(axis=1) > w * 0.01)[0]
    if len(cols) < 2 or len(rows) < 2:
        return None
    x0, x1, y0, y1 = int(cols[0]), int(cols[-1]), int(rows[0]), int(rows[-1])
    if (x1 - x0) * (y1 - y0) < 0.08 * w * h:
        return None
    px, py = int((x1 - x0) * margin) + 10, int((y1 - y0) * margin) + 10
    box = (max(0, x0 - px), max(0, y0 - py), min(w, x1 + px), min(h, y1 + py))
    return None if (box[2] - box[0]) * (box[3] - box[1]) > 0.95 * w * h else box


def cover_image(job, out_png: Path) -> Path | None:
    """封面用图：去掉镜头自带的标题区，只保留内容区，再按内容裁掉大片空白。"""
    from PIL import Image
    from renderers.hyperframes import hf
    frame, seg = pick_frame(job)
    if not frame:
        return None
    im = Image.open(frame).convert("RGB")
    W, H = im.size
    if seg and seg.get("visual_tool") != "motion":
        lay = hf.panel_layout(seg.get("visual_spec") or {}, job.style(), W, H)
        top = max(0, lay["body_top"] - 20)
        im = im.crop((0, top, W, min(H, lay["body_top"] + lay["body_h"] + 20)))
    box = _salient_box(im)
    if box:
        im = im.crop(box)
    im.save(out_png)
    return out_png


def _quotes(text: str) -> str:
    """英文弯引号在中文字体里是全角宽度，统一成直引号。"""
    return (text or "").translate(str.maketrans({"’": "'", "‘": "'", "“": '"', "”": '"'}))


def _cover_html(text: str, lang: str = "zh") -> str:
    t = html.escape(_quotes(text), quote=False)
    if lang != "en":  # 中文封面按字断行：数字/英文串（如 42°、AI）不要被拆开
        t = re.sub(r"[0-9A-Za-z][0-9A-Za-z°%.+\-]*",
                   lambda m: f'<span style="white-space:nowrap">{m.group(0)}</span>', t)
    return re.sub(r"\[\[(.+?)\]\]", r"<em>\1</em>", t)


def render_covers(job, drafts: list[dict], pcfg: dict, out: Path) -> None:
    from playwright.sync_api import sync_playwright
    from renderers.hyperframes import hf
    out.mkdir(parents=True, exist_ok=True)
    tmp = out / "_tmp"
    tmp.mkdir(exist_ok=True)
    if not cover_image(job, tmp / "frame.png"):
        logger.warning("[publish] 没有可用的画面帧，跳过封面")
        return
    style = job.style()
    p = dict(style.get("palette", {}))
    p.setdefault("card", p.get("bg2") or p.get("bg", "#ffffff"))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=settings.chrome_bin())
        try:
            for d in drafts:
                d["covers"] = {}
                for ratio in pcfg[d["id"]].get("covers") or []:
                    W, H = RATIOS[ratio]
                    landscape = W > H
                    page_html = hf._env.get_template("cover.html.j2").render(
                        W=W, H=H, lang=d["lang"], p=p, fonts=style.get("fonts", {}), img="frame.png",
                        layout="landscape" if landscape else "portrait",
                        band=36 if ratio == "9x16" else 42,
                        main=_cover_html(d["cover_text"] or (job.storyboard or {}).get("cover_text", ""), d["lang"]),
                        sub=html.escape(_quotes(d.get("cover_subtext") or "")),
                        max_fs=150 if landscape else (150 if ratio == "9x16" else 136),
                        max_lines=3 if landscape else 2)
                    f = tmp / f"{d['id']}_{ratio}.html"
                    f.write_text(page_html, encoding="utf-8")
                    page = browser.new_page(viewport={"width": W, "height": H})
                    page.goto(f.as_uri(), wait_until="load")
                    page.wait_for_function("() => window.__ready", timeout=15000)
                    png = out / f"{d['id']}_{ratio}.png"
                    page.screenshot(path=str(png))
                    page.close()
                    d["covers"][ratio] = str(png)
        finally:
            browser.close()
    shutil.rmtree(tmp, ignore_errors=True)


# ---------------- 汇总 ----------------

def _markdown(job, drafts: list[dict], subs: dict) -> str:
    st = job.state
    out = [f"# 发布草稿：{(job.storyboard or {}).get('title', job.id)}", "",
           f"- 视频：`{st.get('final', '')}`（{float(st.get('duration') or 0):.1f} 秒，1080×1920）",
           f"- 字幕文件：" + ("、".join(f"`{Path(v).name}`" for v in subs.values()) or "无"), ""]
    for d in drafts:
        tagline = " ".join(f"#{t}" for t in d["tags"])
        out += [f"## {d['name']}（{LANG_NAME.get(d['lang'], d['lang'])}）", ""]
        if d["title"]:
            out += ["**标题**", "```", d["title"], "```"]
        out += ["**描述**", "```", d["description"] + (("\n\n" + tagline) if d["id"] in ("douyin", "xiaohongshu", "tiktok") else ""), "```"]
        if d["id"] not in ("douyin", "xiaohongshu", "tiktok"):
            out += ["**标签**", "```", ("，".join(d["tags"]) if d["lang"] == "zh" else ", ".join(d["tags"])), "```"]
        if d.get("category"):
            out += [f"**建议分区**：{d['category']}"]
        if d.get("covers"):
            out += ["**封面**：" + "、".join(f"`covers/{Path(v).name}`" for v in d["covers"].values())]
        if d.get("notes"):
            out += ["", "> 注意：" + "；".join(d["notes"])]
        out.append("")
    return "\n".join(out)


def make(job, platforms: list[str] | None = None, force: bool = False) -> dict:
    """生成发布草稿；文案按（口播、标题、平台规则）缓存，未变化时只补封面/字幕。"""
    if not (job.state.get("final") and Path(job.state["final"]).exists()):
        raise RuntimeError("还没有成片，先出片再整理发布草稿")
    cfg = load_config()
    enabled = {k: v for k, v in cfg.get("platforms", {}).items() if v.get("enabled", True)}
    pcfg = {k: v for k, v in enabled.items() if not platforms or k in platforms}  # 这次要处理的平台
    if not pcfg:
        raise RuntimeError("没有启用的平台（见 extensions/publish/platforms.yaml）")
    out = job.dir / "publish"
    out.mkdir(exist_ok=True)
    log_dir = job.logs
    sb = job.storyboard or {}
    base = [_transcript(job), sb.get("title"), sb.get("cover_text"), sb.get("sources"), job.state.get("duration")]

    def pkey(pid: str) -> str:  # 每个平台单独缓存：口播/标题/来源/该平台规则不变就复用文案
        return hashlib.md5(json.dumps(base + [enabled[pid]], ensure_ascii=False, sort_keys=True,
                                      default=str).encode()).hexdigest()[:12]

    old = _rj(out / "drafts.json", {}) or {}
    old_d = {d["id"]: d for d in old.get("platforms", [])}
    redo = {pid: p for pid, p in pcfg.items() if force or old_d.get(pid, {}).get("key") != pkey(pid)}
    sub_key = hashlib.md5(json.dumps(base[:2], ensure_ascii=False).encode()).hexdigest()[:12]
    langs = [l for l in (cfg.get("settings", {}).get("subtitles") or []) if l]
    if any(p.get("lang") == "en" for p in enabled.values()) and "en" not in langs:
        langs.append("en")
    need_subs = force or old.get("sub_key") != sub_key or not all((out / "subtitles" / f"{l}.srt").exists() for l in langs)
    with ThreadPoolExecutor(2) as ex:
        fut_copy = ex.submit(write_copy, job, redo, log_dir) if redo else None
        fut_sub = ex.submit(write_subtitles, job, langs, out / "subtitles", log_dir) if need_subs else None
        new = {d["id"]: {**d, "key": pkey(d["id"])} for d in (fut_copy.result() if fut_copy else [])}
        subs = fut_sub.result() if fut_sub else (old.get("subtitles") or {})
    render_covers(job, list(new.values()) + [old_d[pid] for pid in pcfg if pid not in new], pcfg, out / "covers")
    # 合并：这次处理的平台用新结果，其余启用平台保留上次的草稿；按配置顺序排列
    merged = {**{pid: d for pid, d in old_d.items() if pid in enabled}, **{pid: old_d[pid] for pid in pcfg if pid not in new}, **new}
    drafts = [merged[pid] for pid in enabled if pid in merged]
    res = {"sub_key": sub_key, "task_id": job.id, "video": job.state.get("final"), "duration": job.state.get("duration"),
           "platforms": drafts, "subtitles": subs}
    (out / "drafts.json").write_text(json.dumps(res, ensure_ascii=False, indent=2), encoding="utf-8")
    (out / "发布草稿.md").write_text(_markdown(job, drafts, subs), encoding="utf-8")
    job.update(publish={"at": __import__("datetime").datetime.now().isoformat(timespec="seconds"),
                        "platforms": [d["id"] for d in drafts]})
    return res


def main(argv=None):
    from extensions.job import Job
    ap = argparse.ArgumentParser(description="整理各平台发布草稿")
    ap.add_argument("task_id")
    ap.add_argument("--force", action="store_true", help="重写文案和字幕")
    ap.add_argument("--only", default="", help="只做这些平台，逗号分隔（douyin,xiaohongshu,bilibili,tiktok,youtube）")
    a = ap.parse_args(argv)
    r = make(Job(a.task_id), [x for x in a.only.split(",") if x] or None, force=a.force)
    print(json.dumps({d["id"]: {"title": d["title"], "covers": list(d.get("covers", {})), "notes": d["notes"]}
                      for d in r["platforms"]}, ensure_ascii=False, indent=1))
    print("字幕：", r["subtitles"])


if __name__ == "__main__":
    main()
