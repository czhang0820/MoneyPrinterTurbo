"""儿歌动画 · 序列帧模式：人物表演交给生图（Codex image_generation），代码只负责场景、镜头、节拍和合成。

流程：
  plan()        导演方案：角色表 + 场景（背景）+ 动作图（每张 = 同一组角色同一构图的 4 个姿势）+ 分段（逐行用哪张图、怎么换帧、特效）
  assets()      定妆图（全体角色 + 道具一字排开）→ 并行生成动作图 / 背景 / 前景，动作图 Codex 看图自查，不过关重画一次
  render_all()  每段一个子进程：背景平移/推近、按歌词时间换帧、船吃水/地面阴影、前景视差、特效 → 无声 mp4
  合成沿用 director.compose（卡拉OK字幕、转场叠化、响度）。

目录：work/sprite/  master_<h>.png、sheet_<id>_<h>/（img.png、qa.json、f0..f3.png、meta.json）、bg_<id>_<h>.png、fg_<id>_<h>.png、
      sec<i>_<h>/final.mp4（失败写 FAILED）
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from loguru import logger

from extensions import settings

HERE = Path(__file__).parent
REFS = HERE / "refs"
W, H, FPS = 1080, 1920, 30
VERSION = 4  # 合成代码改了会让各段重渲时 +1
GEN_PAR = int(settings.env("KIDSONG_IMAGE_PAR") or 6)        # 同时生图数（实测 6 比 4 素材快约 20%，单张略慢但未被限流）
# 序列帧方案的推理强度：实测 medium 比 high 快约 25 秒、方案质量相当（代码模式仍用 director.EFFORT）
PLAN_EFFORT = settings.env("KIDSONG_PLAN_EFFORT") or "medium"
RENDER_PAR = int(settings.env("KIDSONG_SPRITE_RENDERS") or max(2, (os.cpu_count() or 4) // 2))
EFFECTS = ["none", "bubble", "notes", "hearts", "sparkles", "stars", "splash"]
MODES = ["cycle", "alternate", "hold", "hit"]
SHOT_H = {"wide": 0.28, "medium": 0.38, "close": 0.50}       # 角色组（实心部分）占画高
SHOT_W = {"wide": 0.78, "medium": 0.92, "close": 1.05}       # 宽度上限（close 允许略出画）
GREEN = "#00B140"
MAGENTA = "#FF00FF"


def _h(*parts) -> str:
    return hashlib.md5(json.dumps(parts, ensure_ascii=False, sort_keys=True, default=str).encode()).hexdigest()[:10]


def _file_hash(p: Path) -> str:
    return hashlib.md5(Path(p).read_bytes()).hexdigest()[:10]


def looks() -> dict:
    """rig/index.json 里的位图外观（有参考图的才算）。"""
    from extensions.kidsong import scene as sc
    try:
        idx = json.loads((Path(sc.KIT).parent / "rig" / "index.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return {l["id"]: l for l in idx.get("looks", []) if (REFS / f"{l['id']}.jpg").exists()}


def _looks_text() -> str:
    kid, adult = [], []
    for i, l in looks().items():
        g = "女" if l.get("gender") == "female" else "男"
        (kid if l.get("kind") == "kid" else adult).append(f"{i}（{g}{l.get('age', '')}岁，{l.get('description', '')}）")
    return "小朋友：" + "；".join(kid) + "\n   大人/职业/童话/婴儿：" + "；".join(adult)


# ======================= 1. 导演方案 =======================

PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"}, "world": {"type": "string"}, "story": {"type": "string"},
        "cast": {"type": "array", "items": {"type": "object", "properties": {
            "id": {"type": "string"}, "kind": {"type": "string", "enum": ["kid", "person", "other", "prop"]},
            "look": {"type": "string"}, "desc": {"type": "string"}},
            "required": ["id", "kind", "look", "desc"], "additionalProperties": False}},
        "sets": {"type": "array", "items": {"type": "object", "properties": {
            "id": {"type": "string"}, "desc": {"type": "string"}, "surface": {"type": "string", "enum": ["water", "ground"]},
            "fg": {"type": "string"}},
            "required": ["id", "desc", "surface", "fg"], "additionalProperties": False}},
        "sheets": {"type": "array", "items": {"type": "object", "properties": {
            "id": {"type": "string"}, "who": {"type": "array", "items": {"type": "string"}},
            "setup": {"type": "string"}, "facing": {"type": "string", "enum": ["right", "left", "front"]},
            "contact": {"type": "string", "enum": ["water", "ground", "air"]},
            "poses": {"type": "array", "items": {"type": "string"}}},
            "required": ["id", "who", "setup", "facing", "contact", "poses"], "additionalProperties": False}},
        "sections": {"type": "array", "items": {"type": "object", "properties": {
            "start_line": {"type": "integer"}, "set": {"type": "string"},
            "shot": {"type": "string", "enum": list(SHOT_H)},
            "camera": {"type": "string", "enum": ["static", "pan_left", "pan_right", "push_in"]},
            "x_from": {"type": "number"}, "x_to": {"type": "number"}, "flip": {"type": "boolean"},
            "scene": {"type": "string"}, "action": {"type": "string"},
            "beats": {"type": "array", "items": {"type": "object", "properties": {
                "line": {"type": "integer"}, "sheet": {"type": "string"}, "mode": {"type": "string", "enum": MODES},
                "poses": {"type": "array", "items": {"type": "integer"}}, "effect": {"type": "string", "enum": EFFECTS}},
                "required": ["line", "sheet", "mode", "poses", "effect"], "additionalProperties": False}}},
            "required": ["start_line", "set", "shot", "camera", "x_from", "x_to", "flip", "scene", "action", "beats"],
            "additionalProperties": False}},
    },
    "required": ["title", "world", "story", "cast", "sets", "sheets", "sections"],
    "additionalProperties": False,
}

PLAN_PROMPT = """你是儿童英文儿歌动画的导演（目标观众 2~6 岁）。为这首歌设计一支竖屏 1080×1920 的卡通 MV：画面直接演出歌词意思，
明亮、温暖、可爱，动作简单、跟着节拍。

歌名：{title}
总时长：{dur:.1f} 秒，速度约 {tempo:.0f} BPM。
歌词行（编号、开始–结束秒）：
{lines}

## 制作方式（必须按它来设计，做不到的事不要写）
- 角色和道具由图像模型画成**动作图**：一张动作图 = 同一组角色（1~3 个，最多 4 个）+ 道具，同一个构图和机位，画 4 个姿势
  （①基本姿势，②③④是变化）。4 个姿势之间只有手臂、头、表情、手里的东西在变，整组的位置、大小、朝向不变。
  适合：原地唱、拍手、挥手、点头、左右摇摆、原地跳、四个舞蹈造型、划船（划桨循环）、侧面走路/跑步循环（代码把整组从一边移到另一边）、
  坐着、睡觉/醒来、指东西、吹泡泡、动物的简单动作（鸭子点头、鱼摆尾、鸟扇翅）、物件做表情。
  不适合（不要设计）：两组角色之间的互动（递东西、追逐、拥抱另一组的人）、一个镜头里换地点、4 个以上角色同框、大透视、画面里写字。
- **场景**由图像模型画成一张不带任何角色的横版背景，代码做平移或推近镜头；**前景**（近处的芦苇、花丛、草、栏杆等，画面下角）可选，代码做视差。
- 代码按歌词时间换姿势（mode）：
  cycle：每唱一个词就把 poses 里的姿势依次走一遍（每个 row 划一桨、每个词走一步）；
  alternate：每唱一个词换到 poses 里的下一个（merrily 左右摇、拍手两拍）；
  hold：整行保持 poses[0]，只有轻微起伏；
  hit：保持 poses[0]，唱到这行最后一个词时换成 poses 的最后一个（唱到 dream 闭眼、唱到 star 抬头指）。
- 代码能加的特效（effect）：bubble（梦泡泡，里面是这组角色的缩小版和星星）、notes（音符飘起）、hearts（爱心）、sparkles（闪光）、
  stars（夜空星星眨）、splash（水花）、none。
- 整支 MV 用 {smin}~8 张动作图、1~4 个场景。同一张动作图可以在多段复用，配合换场景、景别、镜头、左右翻转（flip）、特效做变化。
- 歌词分两类：
  **有具体动作的词**（row 划船、clap 拍手、jump 跳、wave 挥手、twinkle 星星眨）每次出现都用同一张动作图演同一个动作，观众一看就懂；
  **泛泛的词**（merrily、happy、la la、dream、life is…）重复出现时要**轮流用不同的动作图**（第一遍左右摇、第二遍拍手、第三遍互相对视笑、第四遍向镜头挥手……），
  同一张图不要连着演三行以上；梦/想象类的词可以固定一个“闭眼做梦”的姿势，但每遍的前半句用不同的动作。

## 要输出
1. title：歌名；world：统一的世界观和配色（1~2 句：地点、时间、天气、主色调）；story：开始 → 发展 → 结尾的小故事（2~3 句），
   有“移动”的歌（划船、坐车、走路）定好前进方向，整支 MV 保持一致。
2. cast：角色和道具（2~7 个），整支 MV 外观固定：
   - kind="kid"：小朋友（建议 2~3 个，以东亚小朋友为主，可以有一个其他肤色的小伙伴），look 从下面挑（彼此不同）；
   - kind="person"：大人/职业/童话/婴儿，look 从下面挑；
   - kind="other"：动物、有脸的物件、交通工具等（如 duck、little star、bus），look 填 ""，desc 写清外观（颜色、特征）；
   - kind="prop"：多张动作图里都会出现的大道具（如小木船、秋千），look 填 ""，desc 写清外观（颜色、材质、形状），保证每张图里是同一件。
   - id 用简短英文小写；desc 一句中文（kid/person 写这首歌里的身份即可）。
   可选 look：
   {looks}
3. sets：场景（1~4 个）。desc 写背景画面（地点、远景、中景、天空、时间，不写人物和动物）；surface：画面下部是水面（water，船/游泳/鸭子）还是地面（ground）；
   fg：前景素材描述（画面左下/右下角的近景植物或物件），不要就填 ""。
4. sheets：动作图（{smin}~8 张，不要少于 {smin} 张）。id 简短英文；who：这张图里的 cast id（含道具）；setup：摆位和机位（谁在左谁在右、坐/站、朝向、道具、手里拿什么，2 句，具体到能画）；
   facing：整组朝向（侧面朝右 right / 朝左 left / 正面 front）；contact：整组落在水面（water）、地面（ground）还是空中（air）；
   poses：正好 4 条，每条一句中文写这个姿势（①写基本姿势，后面写变化；划桨/走路这种循环要写成一个完整循环的 4 个阶段）。
5. sections：把歌分成 {nmin}~{nmax} 段（每段 5~12 秒，按歌词意思切，一段通常 1~4 行）：
   - start_line：从第几行开始（第一段必须是 0，严格递增）；第一段从 0 秒开始（含前奏），最后一段到歌曲结束（含尾奏）。
   - set：用哪个场景；shot：景别 wide（全景，交代环境）/ medium（中景）/ close（近景，角色大）——开头一般 wide，之后交替，不要连续三段同一景别；
   - camera：static / pan_left / pan_right（镜头横移，背景卷动，有移动的段用它，方向和前进方向一致：往右前进用 pan_right）/ push_in（慢慢推近）；
   - x_from、x_to：角色组中心在画面里的横向位置（0=左边缘，1=右边缘），一般 0.5→0.5；走路入画写 0.15→0.6 这种；
   - flip：是否左右翻转整组（让朝右的图朝左）；
   - scene、action：给人看的这一段画面和动作（中文各 1~2 句）；
   - beats：这一段**每一行歌词**一条（line = 行号）；段首有前奏/间奏（第一行歌词开始前超过 1 秒）时再加一条 line=-1。
     每条：sheet（用哪张动作图）、mode、poses（用到的姿势编号 0~3，按顺序；cycle 一般 [0,1,2,3]，alternate 如 [1,2]，hold 如 [0]，hit 如 [0,3]）、effect。
     画面必须能看出在唱这句：row → 划桨，clap → 拍手，dream → 闭眼做梦 + bubble，star → 星星 sparkles。

只输出 JSON。
"""

REVISE_PROMPT = """下面是你之前为这首儿歌设计的动画方案（JSON）。用户提了修改意见，请按意见输出**完整的新方案**（同样的 JSON 格式）。
没被提到的部分保持原样（角色、场景、动作图的文字一字不改，这样没改的图可以直接复用）。

修改意见：{feedback}

当前方案：
```json
{cur}
```
"""


def _prompt(song: dict, title: str) -> str:
    from extensions.kidsong import director as d
    dur = song["duration"]
    return PLAN_PROMPT.format(title=title or "（未命名儿歌）", dur=dur, tempo=song.get("tempo") or 100, lines=d._lines_text(song),
                              looks=_looks_text(), nmin=max(2, round(dur / 12)), nmax=max(3, round(dur / 6)),
                              smin=3 if dur < 30 else 5)


def _clean(res: dict, song: dict, title: str, key: str) -> dict:
    """校正 Codex 输出：id、引用、姿势编号、每行都有 beat。"""
    from extensions.kidsong import director as d
    lk = looks()
    slug = lambda s: (s or "").strip().lower().replace(" ", "_")
    cast = {}
    for c in res["cast"]:
        cid = slug(c["id"]) or f"c{len(cast)}"
        look = c.get("look") if c.get("look") in lk else ""
        kind = c["kind"] if not (c["kind"] in ("kid", "person") and not look) else "other"
        cast[cid] = {"kind": kind, "look": look, "desc": c.get("desc", "")}
    sets = {slug(s["id"]) or f"set{i}": {k: s[k] for k in ("desc", "surface", "fg")} for i, s in enumerate(res["sets"])}
    if not sets:
        raise RuntimeError("导演方案没有场景")
    sheets = {}
    for i, s in enumerate(res["sheets"]):
        poses = (list(s["poses"]) + [s["poses"][-1] if s["poses"] else "同①"] * 4)[:4]
        sheets[slug(s["id"]) or f"sheet{i}"] = {"who": [slug(w) for w in s["who"] if slug(w) in cast], "setup": s["setup"],
                                                 "facing": s["facing"], "contact": s["contact"], "poses": poses}
    if not sheets:
        raise RuntimeError("导演方案没有动作图")
    secs = d._fix_sections(song, [dict(s, actors=[]) for s in res["sections"]])
    first_sheet, first_set = next(iter(sheets)), next(iter(sets))
    lines = song["lines"]
    for k, s in enumerate(secs):
        s.pop("actors", None)
        s["set"] = slug(s.get("set")) if slug(s.get("set")) in sets else first_set
        s["x_from"] = min(max(float(s.get("x_from", 0.5)), 0.05), 0.95)
        s["x_to"] = min(max(float(s.get("x_to", 0.5)), 0.05), 0.95)
        nxt = secs[k + 1]["start_line"] if k + 1 < len(secs) else len(lines)
        own = list(range(s["start_line"], nxt))
        got = {}
        for b in s.get("beats") or []:
            b = dict(b, sheet=slug(b["sheet"]) if slug(b["sheet"]) in sheets else None)
            b["poses"] = [p for p in b.get("poses") or [] if 0 <= int(p) <= 3] or [0]
            if b["line"] in own or b["line"] == -1:
                got[b["line"]] = b
        beats, last = [], None
        for ln in [-1] + own:
            b = got.get(ln)
            if b and not b["sheet"]:
                b["sheet"] = (last or {}).get("sheet") or first_sheet
            if b is None and ln >= 0:
                b = dict(last or {"sheet": first_sheet, "mode": "hold", "poses": [0], "effect": "none"}, line=ln)
            if b:
                beats.append(b)
                last = b
        s["beats"] = beats
    return {"_key": key, "mode": "sprite", "title": res["title"] or title, "world": res["world"], "story": res.get("story", ""),
            "cast": cast, "sets": sets, "sheets": sheets, "sections": secs}


def _for_prompt(p: dict) -> dict:
    keys = ("start_line", "set", "shot", "camera", "x_from", "x_to", "flip", "scene", "action", "beats")
    return {"title": p["title"], "world": p["world"], "story": p.get("story", ""),
            "cast": [{"id": k, **v} for k, v in p["cast"].items()], "sets": [{"id": k, **v} for k, v in p["sets"].items()],
            "sheets": [{"id": k, **v} for k, v in p["sheets"].items()],
            "sections": [{k: s[k] for k in keys} for s in p["sections"]]}


def plan(song: dict, title: str, work: Path, log_dir: Path | None = None, force: bool = False) -> dict:
    from extensions.kidsong import director as d
    from extensions.llm import codex
    work = Path(work)
    path = work / "plan.json"
    key = _h("sprite", title, song["lines"], song["duration"])
    if path.exists() and not force:
        old = json.loads(path.read_text(encoding="utf-8"))
        if old.get("_key") == key:
            return old
    if not song.get("lines"):
        raise RuntimeError("没有识别到歌词行，无法分段（请提供歌词或检查音频）")
    res = codex.run_json(_prompt(song, title), PLAN_SCHEMA, effort=PLAN_EFFORT, model=d.MODEL, timeout=900, log_dir=log_dir,
                         tag="kid_plan")
    p = _clean(res, song, title, key)
    work.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
    return p


def revise(song: dict, p: dict, feedback: str, work: Path, log_dir: Path | None = None) -> dict:
    from datetime import datetime
    from extensions.kidsong import director as d
    from extensions.llm import codex
    if not feedback.strip():
        raise ValueError("修改意见是空的")
    prompt = _prompt(song, p["title"]) + "\n\n" + REVISE_PROMPT.format(
        feedback=feedback.strip(), cur=json.dumps(_for_prompt(p), ensure_ascii=False, indent=1))
    res = codex.run_json(prompt, PLAN_SCHEMA, effort=PLAN_EFFORT, model=d.MODEL, timeout=900, log_dir=log_dir, tag="kid_revise")
    work = Path(work)
    vd = work / "versions"
    vd.mkdir(parents=True, exist_ok=True)
    (vd / f"plan_{datetime.now():%Y%m%d-%H%M%S}.json").write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
    new = _clean(res, song, p["title"], p.get("_key", ""))
    new["feedback"] = (p.get("feedback") or []) + [feedback.strip()]
    (work / "plan.json").write_text(json.dumps(new, ensure_ascii=False, indent=1), encoding="utf-8")
    return new


# ======================= 2. 素材 =======================

STYLE = ("画风：Q 版幼儿绘本手绘水彩，细暖棕描边，柔和渐变，大头小身体，明亮温暖；小朋友是东亚幼儿的可爱脸（参考图）。")
ROLE_TEXT = {"kid": "小朋友", "person": "大人", "other": "角色", "prop": "道具"}


def _cast_lines(p: dict, ids: list[str]) -> str:
    out = []
    for cid in ids:
        c = p["cast"][cid]
        lk = looks().get(c["look"]) if c["look"] else None
        look = f"（外观见参考图 {c['look']}：{lk.get('description', '')}）" if lk else ""
        out.append(f"- {cid}：{ROLE_TEXT.get(c['kind'], '')}，{c['desc']}{look}")
    return "\n".join(out)


def _refs(p: dict, ids: list[str]) -> list[Path]:
    return [REFS / f"{p['cast'][c]['look']}.jpg" for c in ids if p["cast"][c].get("look")]


def _gen(prompt: str, images: list[Path], work: Path, log_dir: Path | None, tag: str) -> Path:
    """Codex 生一张图到 work/img.png（失败重试一次）。"""
    from extensions.llm import codex
    work.mkdir(parents=True, exist_ok=True)
    task = ("用图像生成工具（image_generation" + ("，以附图作参考" if images else "") + "）生成一张图片。\n" + prompt +
            "\n\n生成后把图片保存为当前目录下的 img.png（PNG 格式），不要做其他事情，最后只回复 OK。")
    for attempt in range(2):
        for f in work.glob("*.png"):
            f.unlink()
        try:
            codex.run_agent(task, work, effort="low", timeout=900, log_dir=log_dir, tag=f"{tag}_try{attempt}", images=images)
        except Exception as e:  # noqa: BLE001
            logger.warning(f"[sprite] {tag} 生图失败：{e}")
        pngs = sorted(work.glob("*.png"), key=lambda f: f.stat().st_mtime)
        if pngs:
            if pngs[-1].name != "img.png":
                pngs[-1].replace(work / "img.png")
            return work / "img.png"
    raise RuntimeError(f"Codex 没有生成图片（{tag}）")


def _master_spec(p: dict, sp: Path) -> tuple[str, list[Path], Path]:
    ids = list(p["cast"])
    prompt = (f"定妆图：把下面这些角色和道具在一张横版 3:2 的图里从左到右一字排开（互不遮挡，每个都完整露出），小朋友和大人站着、正面微侧，道具放在旁边。\n"
              f"{_cast_lines(p, ids)}\n世界观：{p['world']}\n{STYLE}\n"
              f"附图是有固定外观的角色的参考图（每张是同一个角色的正面、四分之三侧面、侧面），脸、发型、服装、配色必须和参考图一模一样。\n"
              f"背景是纯色绿幕 {GREEN}，平涂、没有渐变、没有阴影、没有地面；不要任何文字。")
    refs = _refs(p, ids)
    return prompt, refs, sp / f"master_{_h(prompt, [_file_hash(r) for r in refs])}.png"


def _master(p: dict, sp: Path, log_dir: Path | None) -> Path:
    prompt, refs, out = _master_spec(p, sp)
    if not out.exists():
        _gen(prompt, refs, sp / "_gen_master", log_dir, "kid_master").replace(out)
    return out


SHEET_PROMPT = """动画序列帧拼图（sprite sheet）：横版 3:2，2 行 × 2 列共 4 格，格子之间没有边框、没有分隔线、没有编号。
第一张附图是定妆图（角色和道具的标准外观），其余附图是固定外观角色的参考图：脸、发型、服装、配色、道具都必须和附图一模一样。
{style}

这组角色：
{cast}
摆位和机位：{setup}（朝向：{facing}）
四格是同一个画面的四个时刻，按“左上、右上、左下、右下”的顺序：
① {p0}
② {p1}
③ {p2}
④ {p3}
四格里：整组的位置、大小、朝向、机位完全相同，都在格子正中偏下，四周留出空白，任何部分都不能碰到格子边缘；只有手臂、头、表情、手里的东西在变。
{contact}
背景是纯色绿幕 {green}，平涂、没有渐变、没有阴影、没有水、没有地面、没有任何别的东西；角色边缘不要有绿色反光；衣服和道具不要用和绿幕一样的鲜绿色。
不要任何文字。"""

CONTACT = {"water": "整组浮在水上（画到船底/身体下沿为止，不要画水），下沿是一条平的线。",
           "ground": "整组站/坐在地上（画到脚底为止，不要画地面和影子）。",
           "air": "整组在空中（不要画地面）。"}


def _sheet_prompt(p: dict, sid: str) -> str:
    s = p["sheets"][sid]
    return SHEET_PROMPT.format(style=STYLE, cast=_cast_lines(p, s["who"]), setup=s["setup"],
                               facing={"right": "侧面朝右", "left": "侧面朝左", "front": "正面"}[s["facing"]],
                               p0=s["poses"][0], p1=s["poses"][1], p2=s["poses"][2], p3=s["poses"][3],
                               contact=CONTACT[s["contact"]], green=GREEN)


QA_SCHEMA = {"type": "object", "properties": {"ok": {"type": "boolean"}, "problems": {"type": "array", "items": {"type": "string"}}},
             "required": ["ok", "problems"], "additionalProperties": False}
QA_PROMPT = """你在检查一张儿童动画的序列帧拼图（第二张附图），第一张附图是定妆图（标准外观）。这张图的要求：
{want}

只挑会让动画明显穿帮的**硬伤**：
1. 不是 2×2 四格，或格子之间有边框/分隔线/文字/编号；
2. 少了或多了角色/道具，或某个角色明显换了人（发色、衣服颜色和定妆图完全不同）；
3. 某一格完全没做要求的动作（要求划桨却手里没桨、要求闭眼却睁大眼、要求挥手却手放着不动）；
4. 有东西碰到或超出格子边缘；
5. 肢体错误：多手、断手、手和道具明显没连上；
6. 背景不是绿色幕布，或画了水面、地面。
**不要挑**：位置/大小的小偏差（代码会对齐）、朝向角度、手的具体摆法、表情细节、画风和颜色深浅的小差异、道具比例的小差异。
没有硬伤 ok=true、problems=[]；有就逐条写清楚第几格、什么问题。只输出 JSON。"""


def _qa(p: dict, sid: str, master: Path, img: Path, log_dir: Path | None) -> list[str]:
    from extensions.llm import codex
    try:
        r = codex.run_json(QA_PROMPT.format(want=_sheet_prompt(p, sid)), QA_SCHEMA, images=[str(master), str(img)],
                           effort="low", timeout=300, log_dir=log_dir, tag=f"kid_sheetqa_{sid}")
        return [] if r.get("ok") else [x for x in r.get("problems", []) if x.strip()]
    except Exception as e:  # noqa: BLE001
        logger.warning(f"[sprite] 动作图自查失败，跳过：{e}")
        return []


def sheet_dir(p: dict, sid: str, master: Path, sp: Path) -> Path:
    refs = _refs(p, p["sheets"][sid]["who"])
    return sp / f"sheet_{sid}_{_h(_sheet_prompt(p, sid), _file_hash(master), [_file_hash(r) for r in refs])}"


def _sheet(p: dict, sid: str, master: Path, sp: Path, log_dir: Path | None, force: bool = False) -> Path:
    from extensions.kidsong import sprite_img as si
    d = sheet_dir(p, sid, master, sp)
    if (d / "meta.json").exists() and not force:
        return d
    refs = [master] + _refs(p, p["sheets"][sid]["who"])
    base = _sheet_prompt(p, sid)
    problems: list[str] = []
    best = None
    for attempt in range(2):
        prompt = base + ("\n\n上一版有这些问题，这次一定要改掉：\n" + "\n".join(f"- {x}" for x in problems) if problems else "")
        img = _gen(prompt, refs, d / f"_gen{attempt}", log_dir, f"kid_sheet_{sid}{attempt}")
        auto = si.check_sheet(img)
        problems = auto + _qa(p, sid, master, img, log_dir)
        score = len(problems)
        if best is None or score < best[0]:
            best = (score, img, problems)
        if not problems:
            break
    _, img, problems = best
    d.mkdir(parents=True, exist_ok=True)
    (d / "img.png").write_bytes(Path(img).read_bytes())
    (d / "qa.json").write_text(json.dumps({"problems": problems}, ensure_ascii=False, indent=1), encoding="utf-8")
    si.cut_sheet(d / "img.png", d)
    return d


def _bg_spec(p: dict, set_id: str, sp: Path) -> tuple[str, Path]:
    s = p["sets"][set_id]
    water = ("画面下部 45% 是平静的水面（有柔和反光和细小水纹），水面中间一大片空着" if s["surface"] == "water"
             else "画面下部 40% 是平坦的地面（草地/地板/沙地等），中间一大片空着")
    prompt = (f"儿童绘本背景图，横版 3:2，不要任何人物、动物、船和车。{STYLE}\n画面：{s['desc']}\n世界观：{p['world']}\n"
              f"{water}（之后要在这里放角色）。左右两边的内容要能横向连续（会做左右平移镜头）。附图只用来参考画风和配色。不要任何文字。")
    return prompt, sp / f"bg_{set_id}_{_h(prompt)}.png"


def _bg(p: dict, set_id: str, master: Path, sp: Path, log_dir: Path | None) -> Path:
    prompt, out = _bg_spec(p, set_id, sp)
    if not out.exists():
        _gen(prompt, [master], sp / f"_gen_bg_{set_id}", log_dir, f"kid_bg_{set_id}").replace(out)
    return out


def _fg_spec(p: dict, set_id: str, sp: Path) -> tuple[str, Path | None]:
    s = p["sets"][set_id]
    if not s.get("fg", "").strip():
        return "", None
    prompt = (f"前景素材图，横版 3:2。{STYLE}\n画面里只有：左下角一簇和右下角一簇近景（{s['fg']}），从画面底边长出来，中间和上方全部空着。"
              f"背景是纯色品红 {MAGENTA}，平涂、没有渐变、没有阴影；边缘不要有品红反光。附图只用来参考画风。不要任何文字。")
    return prompt, sp / f"fg_{set_id}_{_h(prompt)}.png"


def _fg(p: dict, set_id: str, master: Path, sp: Path, log_dir: Path | None) -> Path | None:
    from extensions.kidsong import sprite_img as si
    prompt, out = _fg_spec(p, set_id, sp)
    if out is None:
        return None
    if not out.exists():
        raw = _gen(prompt, [master], sp / f"_gen_fg_{set_id}", log_dir, f"kid_fg_{set_id}")
        try:
            si.key_file(raw, out)
        except RuntimeError as e:
            logger.warning(f"[sprite] 场景 {set_id} 前景不可用：{e}")
            return None
    return out


def _needs(p: dict, i: int) -> set:
    """第 i 段要用的素材：{(kind, id)}。"""
    sec = p["sections"][i]
    return {("sheet", b["sheet"]) for b in sec["beats"]} | {("bg", sec["set"]), ("fg", sec["set"])}


def assets(p: dict, work: Path, log_dir: Path | None = None, force_sheets: list[str] | None = None,
           on_progress=None, on_item=None) -> dict:
    """生成/取缓存：定妆图、全部动作图、背景、前景。返回 {master, sheets:{id: dir}, bgs:{id: png}, fgs:{id: png|None}}。
    按段落顺序排队（第 1 段要的素材最先画），每画好一张调 on_item(已完成集合, out)，分段可以边画边开始合成。"""
    sp = Path(work) / "sprite"
    sp.mkdir(parents=True, exist_ok=True)
    master = _master(p, sp, log_dir)
    out = {"master": master, "sheets": {}, "bgs": {}, "fgs": {}}
    jobs = []
    for i in range(len(p["sections"])):
        for j in sorted(_needs(p, i), key=lambda x: (x[0] != "bg", x[0] != "sheet", x[1])):
            if j not in jobs:
                jobs.append(j)
    jobs += [j for j in [("sheet", k) for k in p["sheets"]] + [("bg", k) for k in p["sets"]] + [("fg", k) for k in p["sets"]]
             if j not in jobs]
    errs, done, ok = [], [], set()
    lock = threading.Lock()

    def one(j):
        kind, k = j
        good = False
        try:
            if kind == "sheet":
                out["sheets"][k] = _sheet(p, k, master, sp, log_dir, force=k in (force_sheets or []))
            elif kind == "bg":
                out["bgs"][k] = _bg(p, k, master, sp, log_dir)
            else:
                out["fgs"][k] = _fg(p, k, master, sp, log_dir)
            good = True
        except Exception as e:  # noqa: BLE001
            logger.exception(f"[sprite] {kind} {k} 失败")
            errs.append(f"{kind} {k}：{e}")
        with lock:
            done.append(j)
            if good:
                ok.add(j)
            if on_progress:
                on_progress(len(done) / len(jobs))
            snap = set(ok)
        if on_item:
            on_item(snap, out)

    with ThreadPoolExecutor(max_workers=GEN_PAR) as ex:
        list(ex.map(one, jobs))
    if errs:
        raise RuntimeError("；".join(errs))
    return out


# ======================= 3. 分段合成 =======================

def _sec_spec(song: dict, p: dict, i: int, a: dict) -> dict:
    """渲染一段所需的全部信息（可 JSON 化，交给子进程）。"""
    from extensions.kidsong import director as d
    secs = p["sections"]
    sec = secs[i]
    t0 = sec["start"]
    t1 = sec["end"] + (d.TAIL if i < len(secs) - 1 else 0)
    lines = [dict(l, idx=k) for k, l in enumerate(song["lines"])]
    words = [w for w in song["words"] if t0 - 1 <= w["start"] < t1 + 1]
    used = {b["sheet"] for b in sec["beats"]}
    # 同一场景前面几段镜头走过的距离：接着走，背景连续
    pan0 = 0.0
    for s in secs[:i]:
        if s["set"] == sec["set"]:
            pan0 += _pan_len(s)
    return {"t0": t0, "t1": t1, "sec": sec, "lines": lines, "words": words, "beats_song": song.get("beats") or [],
            "sheets": {k: str(a["sheets"][k]) for k in used}, "sheet_defs": {k: p["sheets"][k] for k in used},
            "bg": str(a["bgs"][sec["set"]]), "fg": str(a["fgs"].get(sec["set"]) or ""), "surface": p["sets"][sec["set"]]["surface"],
            "pan0": pan0, "set_pan": sum(_pan_len(s) for s in secs if s["set"] == sec["set"]), "W": W, "H": H, "FPS": FPS, "version": VERSION, "ffmpeg": str(settings.ffmpeg())}


def _pan_len(sec: dict) -> float:
    dur = sec["end"] - sec["start"]
    return {"pan_right": 1, "pan_left": -1}.get(sec["camera"], 0) * 95 * dur


def section_dir(song: dict, p: dict, i: int, work: Path, a: dict) -> tuple[Path, dict]:
    spec = _sec_spec(song, p, i, a)
    # 按动作图 id 排序：used 是 set，迭代顺序每个进程不同，不排序会让缓存键每次都变、分段白白重渲
    key = _h(spec, [_file_hash(Path(spec["sheets"][k]) / "meta.json") for k in sorted(spec["sheets"])])
    return Path(work) / "sprite" / f"sec{i:02d}_{key}", spec


def render_section(song: dict, p: dict, i: int, work: Path, a: dict, force: bool = False) -> dict:
    d, spec = section_dir(song, p, i, work, a)
    out = d / "final.mp4"
    if out.exists() and not force:
        return {"video": str(out), "dir": str(d)}
    d.mkdir(parents=True, exist_ok=True)
    (d / "FAILED").unlink(missing_ok=True)
    (d / "spec.json").write_text(json.dumps(spec, ensure_ascii=False), encoding="utf-8")
    root = HERE.parent.parent
    r = subprocess.run([sys.executable, "-m", "extensions.kidsong.sprite_render", str(d / "spec.json"), str(out)],
                       cwd=str(root), capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0 or not out.exists():
        msg = (r.stderr or r.stdout)[-3000:]
        (d / "FAILED").write_text(msg, encoding="utf-8")
        raise RuntimeError(f"第 {i + 1} 段合成失败：{msg[-400:]}")
    return {"video": str(out), "dir": str(d)}


def render_all(song: dict, p: dict, work: Path, log_dir: Path | None = None, only: list[int] | None = None,
               on_done=None, force: bool = False, force_sheets: list[str] | None = None,
               on_asset_progress=None) -> list[dict]:
    """素材和分段流水线：某段要的素材一画齐就开始合成这一段，不等全部素材。"""
    idxs = only if only is not None else list(range(len(p["sections"])))
    need = {i: _needs(p, i) for i in idxs}
    out, errs, started = {}, [], set()
    lock = threading.Lock()
    rex = ThreadPoolExecutor(max_workers=RENDER_PAR)

    def one(i, a):
        try:
            out[i] = render_section(song, p, i, work, a, force=force)
            if on_done:
                on_done(i)
        except Exception as e:  # noqa: BLE001
            errs.append(str(e))
            logger.exception(f"[sprite] 第 {i + 1} 段失败")

    def on_item(have, a):
        with lock:
            for i in idxs:
                if i not in started and need[i] <= have:
                    started.add(i)
                    rex.submit(one, i, a)

    try:
        a = assets(p, work, log_dir, force_sheets=force_sheets, on_progress=on_asset_progress, on_item=on_item)
        on_item({j for i in idxs for j in need[i]}, a)  # 全部素材都是缓存时 on_item 也会被调；这里兜底
    except Exception as e:  # noqa: BLE001
        errs.append(str(e))
    finally:
        rex.shutdown(wait=True)
    if errs:
        raise RuntimeError("；".join(errs))
    return [out[i] for i in idxs]


def sections_status(song: dict, p: dict, work: Path) -> list[dict]:
    """界面用：各段当前结果（只看缓存，不生成）。"""
    try:
        a = cached_assets(p, work)
    except FileNotFoundError:
        a = None
    res = []
    for i in range(len(p["sections"])):
        d = None
        if a:
            d, _ = section_dir(song, p, i, work, a)
        res.append({"dir": d, "video": d / "final.mp4" if d and (d / "final.mp4").exists() else None,
                    "failed": (d / "FAILED").read_text(encoding="utf-8") if d and (d / "FAILED").exists() else "",
                    "warning": False, "preview": None})
    return res


def cached_assets(p: dict, work: Path) -> dict:
    """只取已生成的素材（缺了抛 FileNotFoundError）。"""
    sp = Path(work) / "sprite"
    _, _, master = _master_spec(p, sp)
    if not master.exists():
        raise FileNotFoundError("master")
    a = {"master": master, "sheets": {}, "bgs": {}, "fgs": {}}
    for sid in p["sheets"]:
        d = sheet_dir(p, sid, master, sp)
        if not (d / "meta.json").exists():
            raise FileNotFoundError(sid)
        a["sheets"][sid] = d
    for k in p["sets"]:
        _, bg = _bg_spec(p, k, sp)
        _, fg = _fg_spec(p, k, sp)
        if not bg.exists() or (fg is not None and not fg.exists()):
            raise FileNotFoundError(k)
        a["bgs"][k], a["fgs"][k] = bg, fg
    return a
