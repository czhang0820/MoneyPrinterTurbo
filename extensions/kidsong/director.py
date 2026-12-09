"""儿歌导演：歌词 → 动画方案（世界观 + 角色表 + 分段）→ 每段 Codex 写 scene.js（kidkit）→ 预检/修复 → 渲染 → 合成卡拉OK成片。

方案 plan.json：
  {title, world, bg, cast:{id:{type, ...外观}}, sections:[{start_line, start, end, scene, action, actors, camera}]}
每段缓存：work/scenes/<hash>/（scene_try*.js、pre*/ 预检截图、final.mp4、layout_warning.txt / FAILED）。
"""
from __future__ import annotations

import hashlib
import json
import subprocess
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

import yaml
from loguru import logger

from extensions import settings
from extensions.kidsong import scene as kscene

HERE = Path(__file__).parent
W, H, FPS = 1080, 1920, 30
TAIL = 0.45  # 每段多渲染一点，给转场叠化用（≥ style.transition.duration）
KIT_VERSION = 1  # kidkit 改动会让旧脚本出错时 +1（让所有段重新生成）；平常改 kidkit 不影响已出的段
ANIMALS = ("duck fish frog bird butterfly bunny cat dog bear sheep pig cow horse chick owl monkey elephant lion spider whale "
           "goat rooster hen donkey turkey goose giraffe zebra tiger panda kangaroo penguin polarbear hippo crocodile snake "
           "fox deer squirrel hedgehog mouse raccoon koala sloth rhino camel shark octopus crab turtle starfish dolphin "
           "jellyfish seahorse seal bee ladybug ant caterpillar snail dragonfly firefly parrot swan flamingo peacock eagle "
           "dinosaur unicorn dragon").split()
FRIENDS = ("star moon sun cloud rainbow egg wall bus train car firetruck tractor airplane rocket hotairballoon sailboat "
           "teapot clock cake apple banana strawberry ball balloon book bed spider_web").split()
ROLES = "baby mom dad grandma grandpa teacher farmer chef doctor firefighter police princess prince pirate astronaut builder".split()
KID_KEYS = ("skin", "hair", "hairColor", "shirt", "pants", "dress", "hat", "hatColor", "top", "pattern", "socks", "bib",
            "age", "outfit")


def style() -> dict:
    return yaml.safe_load((HERE / "style.yaml").read_text(encoding="utf-8"))


def cap_top() -> int:
    """kidkit 自检用的歌词区上沿：歌词条中心在 position_pct，两行字高约 ±110px。"""
    c = style()["captions"]
    return int(H * float(c.get("position_pct", 86)) / 100) - 120


# ---------------- 1. 导演方案 ----------------

_CAST_ITEM = {
    "type": "object",
    "properties": {
        "id": {"type": "string"}, "type": {"type": "string", "enum": ["kid", "person"] + ANIMALS + FRIENDS},
        "role": {"type": "string"}, "age": {"type": "string"}, "outfit": {"type": "string"},
        "accessories": {"type": "array", "items": {"type": "string", "enum": ["glasses", "hairclip", "backpack"]}},
        "options_json": {"type": "string"},
        "desc": {"type": "string"},
        "skin": {"type": "string"}, "hair": {"type": "string"}, "hairColor": {"type": "string"},
        "shirt": {"type": "string"}, "pants": {"type": "string"}, "dress": {"type": "boolean"},
        "hat": {"type": "string"}, "hatColor": {"type": "string"}, "color": {"type": "string"},
        "top": {"type": "string"}, "pattern": {"type": "string"}, "socks": {"type": "string"}, "bib": {"type": "boolean"},
    },
    "required": ["id", "type", "desc", "skin", "hair", "hairColor", "shirt", "pants", "dress", "hat", "hatColor", "color",
                 "top", "pattern", "socks", "bib", "role", "age", "outfit", "accessories", "options_json"],
    "additionalProperties": False,
}
PLAN_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "world": {"type": "string"},
        "bg": {"type": "string"},
        "cast": {"type": "array", "items": _CAST_ITEM},
        "sections": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "start_line": {"type": "integer"},
                "scene": {"type": "string"}, "action": {"type": "string"},
                "actors": {"type": "array", "items": {"type": "string"}},
                "camera": {"type": "string"},
            },
            "required": ["start_line", "scene", "action", "actors", "camera"],
            "additionalProperties": False,
        }},
    },
    "required": ["title", "world", "bg", "cast", "sections"],
    "additionalProperties": False,
}

PLAN_PROMPT = """你是儿童英文儿歌动画的导演（目标观众 2~6 岁）。根据歌词设计一支竖屏 1080×1920 的卡通 MV：
画面要**直接演出歌词内容**（唱 row your boat 就是小朋友在水上划船，唱 twinkle star 就是夜空星星眨眼），
明亮、温暖、可爱、动作简单重复、跟着节拍动；每段画面都要有能看出“在唱这句”的动作。

歌名：{title}
总时长：{dur:.1f} 秒，速度约 {tempo:.0f} BPM。
歌词行（编号、开始–结束秒）：
{lines}

## 要输出
1. world：整支 MV 的统一世界观和画面风格（1~3 句：地点、时间、天气、主色调），每一段都在这个世界里。
2. bg：底色（十六进制，和天空/环境主色一致）。
3. cast：角色表（2~7 个，主角 + 歌词里出现的角色），整支 MV 外观固定。画风统一是 Q 版幼儿手绘水彩：
   - type="kid" 的小朋友（主角，建议 2~3 个，Q 版幼儿手绘水彩画风；**以东亚小朋友为主**，可以有一个其他肤色的小伙伴；发型、衣服各不相同）：
     skin ∈ ivory peach warm honey（东亚肤色，优先）light fair tan brown dark；
     hair ∈ ponytail baby short long pigtails bun spiky curly bald；hairColor 深棕/黑为主（#3a2418 #2a1a12 #5a3420 之类）；
     shirt/pants 用柔和明快的十六进制色；dress 是否穿裙子；top ∈ tee hoodie jacket striped；pattern ∈ none stripes dots flowers；
     socks ∈ none striped；bib 是否戴小围兜/领巾；hat ∈ none cap sunhat bow crown；hatColor；color 填 ""；
     age ∈ toddler kid big（幼儿 / 默认 / 哥哥姐姐）；outfit ∈ none raincoat pajamas swimsuit winter apron costume_bunny（按歌的场景选，如下雨→raincoat、睡觉→pajamas、海边→swimsuit）；
     accessories 可选 glasses hairclip backpack；role 填 ""。
   - type="person" 的人物（歌里有大人/家人/职业时用，role ∈ {roles}）：如 Old MacDonald → farmer，Baby Shark 一家用 shark，Ten in the Bed 用 bed。
     skin/hair/hairColor/shirt/pants/hatColor 可填（东亚面孔为主），其余外观字段填 ""，dress=false，bib=false，age/outfit 填 ""。
   - 动物 type ∈ {animals}：外观字段填 ""（dress=false，bib=false，accessories=[]）；color 可填主色或 ""（默认色）。
   - 有脸的物件 / 交通工具 type ∈ {friends}（Twinkle Star → star，Humpty Dumpty → egg + wall，Wheels on the Bus → bus，I'm a Little Teapot → teapot，
     Hickory Dickory Dock → clock + mouse）：外观字段填 ""。
   - options_json：该角色的特有参数（JSON 字符串，没有填 "{{}}"），如 shark {{"size":"baby"}}、bus {{"riders":4}}、train {{"cars":3}}、cake {{"candles":5}}、
     baby {{"posture":"crawl"}}、kid {{"glassesColor":"#c46a4a","backpackColor":"#7bb8e8"}}、moon {{"nightcap":true}}。
   - id 用简短英文小写（mia、leo、duck）；desc 一句中文说明。
   - 歌词里出现的人物/动物/物件优先用上并放进角色表（保证每段外观一致）；工具包没有的东西不要放进角色表，在分段的 scene 里描述，由动画师自己画。
4. sections：把歌曲分成 {nmin}~{nmax} 段，每段 5~12 秒，按歌词意思切（一段通常 1~4 行）：
   - start_line：这一段从第几行歌词开始（第一段必须是 0，严格递增）；第一段从 0 秒开始（含前奏），最后一段到歌曲结束（含尾奏）。
   - scene：这一段的画面（地点、背景元素、角色在哪里，2~3 句，具体到能画）。相邻段可以换景别/换角度/换地点，但保持同一个世界。
   - action：角色在做什么动作、怎么跟着歌词和节拍动（2~3 句，具体：谁划船、谁拍手、鸭子从哪游到哪、什么时候星星出现）。
   - actors：这一段出场的角色 id（来自 cast）。
   - camera：镜头（固定 / 慢慢推近 / 跟着船平移 等，一句）。
   - 重复的歌词段（轮唱、第二遍）要换一种演法（不同角度、加新元素、夜晚版、角色轮流唱），不要和前面一模一样。

只输出 JSON。
"""


def _lines_text(song: dict) -> str:
    return "\n".join(f"{i}. [{l['start']:.1f}–{l['end']:.1f}] {l['text']}" for i, l in enumerate(song["lines"]))


def _bounds(song: dict, starts: list[int]) -> list[tuple[float, float]]:
    lines, dur = song["lines"], song["duration"]
    cuts = [0.0] + [max(0.0, lines[i]["start"] - 0.3) for i in starts[1:]] + [dur]
    return [(round(cuts[k], 3), round(cuts[k + 1], 3)) for k in range(len(starts))]


def _fix_sections(song: dict, secs: list[dict]) -> list[dict]:
    """start_line 排序去重；时长 < 3 秒的段并到前一段；首段从 0 开始。"""
    n = len(song["lines"])
    secs = sorted([s for s in secs if 0 <= int(s["start_line"]) < n], key=lambda s: s["start_line"])
    out = []
    for s in secs:
        if out and s["start_line"] <= out[-1]["start_line"]:
            continue
        out.append(dict(s))
    if not out:
        raise RuntimeError("导演方案没有有效的分段")
    out[0]["start_line"] = 0
    while True:
        b = _bounds(song, [s["start_line"] for s in out])
        short = [k for k, (a, e) in enumerate(b) if e - a < 3.0 and len(out) > 1]
        if not short:
            break
        k = short[0]
        out.pop(k if k > 0 else 1)
    for s, (a, e) in zip(out, _bounds(song, [s["start_line"] for s in out])):
        s["start"], s["end"] = a, e
    return out


def plan(song: dict, title: str, work: Path, log_dir: Path | None = None, force: bool = False) -> dict:
    from extensions.llm import codex
    work = Path(work)
    path = work / "plan.json"
    key = hashlib.md5(json.dumps([title, song["lines"], song["duration"]], ensure_ascii=False).encode()).hexdigest()[:12]
    if path.exists() and not force:
        old = json.loads(path.read_text(encoding="utf-8"))
        if old.get("_key") == key:
            return old
    if not song.get("lines"):
        raise RuntimeError("没有识别到歌词行，无法分段（请提供歌词或检查音频）")
    dur = song["duration"]
    prompt = PLAN_PROMPT.format(title=title or "（未命名儿歌）", dur=dur, tempo=song.get("tempo") or 100,
                                lines=_lines_text(song), animals=" ".join(ANIMALS), friends=" ".join(FRIENDS), roles=" ".join(ROLES),
                                nmin=max(2, round(dur / 12)), nmax=max(3, round(dur / 6)))
    res = codex.run_json(prompt, PLAN_SCHEMA, effort="medium", timeout=900, log_dir=log_dir, tag="kid_plan")
    p = _from_result(res, song, title, key)
    work.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
    return p


REVISE_PROMPT = """下面是你之前为这首儿歌设计的动画方案（JSON）。用户提了修改意见，请按意见输出**完整的新方案**（同样的 JSON 格式）。
没被提到的部分尽量保持不变（角色外观、分段、各段描述），这样没改的段落可以直接复用。

修改意见：{feedback}

当前方案：
```json
{cur}
```
"""


_KNOWN = {"type", "desc", "skin", "hair", "hairColor", "shirt", "pants", "dress", "hat", "hatColor", "color", "top",
          "pattern", "socks", "bib", "role", "age", "outfit", "glasses", "hairclip", "backpack"}


def _plan_for_prompt(p: dict) -> dict:
    cast = []
    for cid, c in p["cast"].items():
        cast.append({"id": cid, "type": c["type"], "desc": c.get("desc", ""),
                     **{k: c.get(k, False if k in ("dress", "bib") else "") for k in
                        ("skin", "hair", "hairColor", "shirt", "pants", "dress", "hat", "hatColor", "color",
                         "top", "pattern", "socks", "bib", "role", "age", "outfit")},
                     "accessories": [a for a in ("glasses", "hairclip", "backpack") if c.get(a)],
                     "options_json": json.dumps({k: v for k, v in c.items() if k not in _KNOWN}, ensure_ascii=False)})
    return {"title": p["title"], "world": p["world"], "bg": p.get("bg", ""), "cast": cast,
            "sections": [{k: s[k] for k in ("start_line", "scene", "action", "actors", "camera")} for s in p["sections"]]}


def _from_result(res: dict, song: dict, title: str, key: str) -> dict:
    cast = {}
    for c in res["cast"]:
        cid = (c["id"] or "").strip().lower().replace(" ", "_") or f"c{len(cast)}"
        d = {"type": c["type"], "desc": c.get("desc", "")}
        if c["type"] in ("kid", "person"):
            d.update({k: c[k] for k in KID_KEYS if c.get(k) not in ("", None, "none") or k in ("dress", "bib")})
            for a in c.get("accessories") or []:
                d[a] = True
            if c["type"] == "person":
                d["role"] = c.get("role") if c.get("role") in ROLES else "mom"
                for k in ("dress", "bib", "age", "outfit"):
                    d.pop(k, None)
        elif c.get("color"):
            d["color"] = c["color"]
        try:
            opts = json.loads(c.get("options_json") or "{}")
            if isinstance(opts, dict):
                d.update({k: v for k, v in opts.items() if k not in ("type", "desc", "name")})
        except ValueError:
            pass
        cast[cid] = d
    secs = _fix_sections(song, res["sections"])
    for s in secs:
        s["actors"] = [a for a in s.get("actors", []) if a in cast]
    return {"_key": key, "title": res["title"] or title, "world": res["world"], "bg": res["bg"] or "#bfe9ff",
            "cast": cast, "sections": secs}


def revise(song: dict, p: dict, feedback: str, work: Path, log_dir: Path | None = None) -> dict:
    """按修改意见改方案；旧方案存 versions/ 可撤销。"""
    from extensions.llm import codex
    if not feedback.strip():
        raise ValueError("修改意见是空的")
    base = PLAN_PROMPT.format(title=p["title"], dur=song["duration"], tempo=song.get("tempo") or 100,
                              lines=_lines_text(song), animals=" ".join(ANIMALS), friends=" ".join(FRIENDS), roles=" ".join(ROLES),
                              nmin=max(2, round(song["duration"] / 12)), nmax=max(3, round(song["duration"] / 6)))
    prompt = base + "\n\n" + REVISE_PROMPT.format(feedback=feedback.strip(),
                                                   cur=json.dumps(_plan_for_prompt(p), ensure_ascii=False, indent=1))
    res = codex.run_json(prompt, PLAN_SCHEMA, effort="medium", timeout=900, log_dir=log_dir, tag="kid_revise")
    work = Path(work)
    vd = work / "versions"
    vd.mkdir(parents=True, exist_ok=True)
    (vd / f"plan_{datetime.now():%Y%m%d-%H%M%S}.json").write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
    new = _from_result(res, song, p["title"], p.get("_key", ""))
    new["feedback"] = (p.get("feedback") or []) + [feedback.strip()]
    (work / "plan.json").write_text(json.dumps(new, ensure_ascii=False, indent=1), encoding="utf-8")
    return new


def undo(work: Path) -> dict | None:
    vd = Path(work) / "versions"
    vs = sorted(vd.glob("plan_*.json")) if vd.exists() else []
    if not vs:
        return None
    old = json.loads(vs[-1].read_text(encoding="utf-8"))
    (Path(work) / "plan.json").write_text(json.dumps(old, ensure_ascii=False, indent=1), encoding="utf-8")
    vs[-1].unlink()
    return old


def save_plan(work: Path, p: dict, song: dict) -> dict:
    """界面改过方案后保存（重算分段时间）。"""
    p = dict(p)
    p["sections"] = _fix_sections(song, p["sections"])
    (Path(work) / "plan.json").write_text(json.dumps(p, ensure_ascii=False, indent=1), encoding="utf-8")
    return p


# ---------------- 2. 每段动画 ----------------

SCENE_SCHEMA = {
    "type": "object",
    "properties": {"plan": {"type": "string"}, "code": {"type": "string"}},
    "required": ["plan", "code"],
    "additionalProperties": False,
}

SCENE_PROMPT = """你是儿童卡通动画师。用 kidkit（SVG 卡通工具包）写一个 ES module 场景脚本，做儿歌 MV 里的一段动画。

## 整支 MV
歌名：{title}
世界观：{world}
角色表（K.actor(id) 建，外观已固定，不要改）：
{cast}

## 这一段（第 {idx}/{total} 段，时长 {dur:.2f} 秒，t 从 0 到 {dur:.2f}）
画面：{scene}
动作：{action}
出场角色：{actors}
镜头：{camera}
本段歌词（本段时间，秒）：
{lines}
节拍：约 {tempo:.0f} BPM，K.beats 给出本段每一拍的时间。{neighbors}

## 必须遵守
1. 写法固定：
   ```js
   export default function build(K) {{
     // 建背景、角色、道具（只建一次）
     return (t) => {{
       // 只根据 t 摆放所有东西（纯函数：同一个 t 画面完全一样）
     }};
   }}
   ```
2. 不要 import，不要用 Math.random（用 K.rand(seed)）、Date、performance.now、setTimeout、requestAnimationFrame、fetch；不要写文字（歌词条由别的程序画）。
3. 构图：竖屏 1080×1920。**先铺满背景**（K.sky 或自己画的整屏背景 + 地面/水面延伸到画面底部，不能露出空白）。
   主角小朋友要大（scale 0.7~1.2，至少占画面高度 18%），放在画面中部（脸的 y 在 500~{face_max}），
   **脸不能进入底部歌词区 y > {cap_top}**；几个小朋友之间头不要重叠（左右间距 ≥ 260px × scale）。
4. 一直在动：唱歌的角色每帧 `sing(t)` + `autoBlink(t)`；身体跟节拍（pose 的相位用 K.beatPhase / K.beatIndex），
   背景也要有缓慢的动（云飘、水波、太阳转、星星闪、花草摇）；不能有静止超过 1 秒的画面。
5. 出场用缓动（K.span + 位移/缩放/淡入），段首 0.3 秒内主角就要在画面里；动作幅度适合幼儿观看：清楚、可爱、不吓人。
6. 渲染前会自动检查：脚本报错、角色出画、太小、脸进歌词区、头互相重叠 —— 都会让你修改。

## kidkit 说明
{kit}

## 参考示例（Row Row Your Boat 的一段，体现写法和质量，不要照抄构图）
```js
{example}
```

只输出 JSON：{{"plan": "一句话说明这段怎么演", "code": "完整 scene.js 代码"}}。
"""

FIX_PROMPT = """上一次的脚本没通过检查。请修正后输出完整的新脚本（同样的 JSON 格式），保持这一段的内容和时长 {dur:.2f} 秒。

问题：
```
{err}
```

上一次的脚本：
```js
{code}
```
"""


def _cast_text(cast: dict) -> str:
    out = []
    for cid, c in cast.items():
        attrs = ", ".join(f"{k}={v}" for k, v in c.items() if k not in ("desc",))
        out.append(f"- {cid}：{c.get('desc', '')}（{attrs}）")
    return "\n".join(out)


def _section_key(p: dict, sec: dict, part: dict, dur: float) -> str:
    return hashlib.md5(json.dumps([p["world"], p["cast"], p.get("bg"), sec.get("scene"), sec.get("action"),
                                   sec.get("actors"), sec.get("camera"), part["lines"], round(dur, 2), cap_top(), KIT_VERSION],
                                  ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]


def render_section(song: dict, p: dict, idx: int, work: Path, log_dir: Path | None = None,
                   force: bool = False) -> dict:
    """生成并渲染第 idx 段 → {video, dir, plan, warning}。"""
    from extensions.llm import codex
    from renderers.hyperframes import hf
    secs = p["sections"]
    sec = secs[idx]
    dur = sec["end"] - sec["start"] + (TAIL if idx < len(secs) - 1 else 0)
    part = kscene.section_song(song, sec["start"], sec["start"] + dur)
    d = Path(work) / "scenes" / f"{idx:02d}_{_section_key(p, sec, part, dur)}"
    final = d / "final.mp4"
    kit_hash = kscene.kit_hash()
    kit_file = d / "kit.txt"
    ok_code = d / "scene_ok.js"
    if final.exists() and not force:
        if not kit_file.exists() or kit_file.read_text() == kit_hash or not ok_code.exists():
            return {"video": str(final), "dir": str(d), "warning": (d / "layout_warning.txt").exists()}
        # kidkit 更新了（角色画法变了）：用已通过的脚本重新渲染，不再调用 Codex；新 kit 下报错才重新生成
        try:
            proj = kscene.project(d / "proj", ok_code.read_text(encoding="utf-8"), part, p["cast"],
                                  {"bg": p.get("bg") or "#bfe9ff"}, dur, W, H, cap_top=cap_top())
            kscene.preflight(proj, dur, W, H)
            hf.run_render(proj.resolve(), final.resolve())
            kit_file.write_text(kit_hash)
            return {"video": str(final), "dir": str(d), "warning": (d / "layout_warning.txt").exists()}
        except RuntimeError as e:
            logger.warning(f"[kidsong] 第 {idx + 1} 段旧脚本在新 kidkit 下出错，重新生成：{str(e)[:120]}")
    d.mkdir(parents=True, exist_ok=True)
    for f in ("FAILED", "layout_warning.txt"):
        (d / f).unlink(missing_ok=True)
    nb = []
    if idx > 0:
        nb.append(f"上一段：{secs[idx - 1]['scene']}")
    if idx + 1 < len(secs):
        nb.append(f"下一段：{secs[idx + 1]['scene']}")
    ct = cap_top()
    prompt = SCENE_PROMPT.format(
        title=p["title"], world=p["world"], cast=_cast_text(p["cast"]), idx=idx + 1, total=len(secs), dur=dur,
        scene=sec["scene"], action=sec["action"], actors="、".join(sec.get("actors") or []) or "（自定）",
        camera=sec.get("camera") or "固定", tempo=song.get("tempo") or 100,
        lines="\n".join(f"[{l['start']:.1f}–{l['end']:.1f}] {l['text']}" for l in part["lines"]) or "（这段是前奏/间奏，没有歌词）",
        neighbors=("\n（衔接参考）" + "；".join(nb)) if nb else "",
        face_max=ct - 80, cap_top=ct,
        kit=(HERE / "kidkit_api.md").read_text(encoding="utf-8"),
        example=(HERE / "example_scene.js").read_text(encoding="utf-8").strip())
    res = codex.run_json(prompt, SCENE_SCHEMA, effort="medium", timeout=900, log_dir=log_dir, tag=f"kid_scene{idx}")
    code, how = res["code"], res.get("plan", "")
    proj = d / "proj"
    palette = {"bg": p.get("bg") or "#bfe9ff"}
    last_err, layout_only = "", False
    for attempt in range(3):
        (d / f"scene_try{attempt}.js").write_text(code, encoding="utf-8")
        try:
            kscene.check_code(code)
            kscene.project(proj, code, part, p["cast"], palette, dur, W, H, cap_top=ct)
            issues = kscene.preflight(proj, dur, W, H, shots=d / f"pre{attempt}")
            if not issues:
                last_err = ""
                break
            last_err, layout_only = "布局检查：\n" + "\n".join(issues[:12]), True
        except RuntimeError as e:
            last_err, layout_only = str(e), False
        logger.info(f"[kidsong] 第 {idx + 1} 段第 {attempt + 1} 次预检未通过：{last_err.splitlines()[0][:120]}")
        if attempt == 2:
            break
        res = codex.run_json(prompt + "\n\n" + FIX_PROMPT.format(dur=dur, err=last_err[-3000:], code=code), SCENE_SCHEMA,
                             effort="medium", timeout=900, log_dir=log_dir, tag=f"kid_scene{idx}_fix{attempt + 1}")
        code, how = res["code"], res.get("plan", how)
    if last_err and not layout_only:
        (d / "FAILED").write_text(last_err[-2000:], encoding="utf-8")
        raise RuntimeError(f"第 {idx + 1} 段动画失败：{last_err[-300:]}")
    if last_err:
        (d / "layout_warning.txt").write_text(last_err, encoding="utf-8")
        logger.warning(f"[kidsong] 第 {idx + 1} 段仍有布局问题，照常出片")
    (d / "plan.txt").write_text(how, encoding="utf-8")
    ok_code.write_text(code, encoding="utf-8")
    hf.run_render(proj.resolve(), final.resolve())
    kit_file.write_text(kit_hash)
    return {"video": str(final), "dir": str(d), "warning": bool(last_err)}


def render_all(song: dict, p: dict, work: Path, log_dir: Path | None = None, workers: int = 3,
               only: list[int] | None = None, on_done=None) -> list[dict]:
    idxs = only if only is not None else list(range(len(p["sections"])))
    out: dict[int, dict] = {}
    errs = []

    def one(i):
        try:
            out[i] = render_section(song, p, i, work, log_dir)
            if on_done:
                on_done(i)
        except Exception as e:  # noqa: BLE001
            errs.append(f"第 {i + 1} 段：{e}")
            logger.exception(f"[kidsong] 第 {i + 1} 段失败")

    with ThreadPoolExecutor(max_workers=workers) as ex:
        list(ex.map(one, idxs))
    if errs:
        raise RuntimeError("；".join(errs))
    return [out[i] for i in idxs]


# ---------------- 3. 合成 ----------------

def compose(song: dict, p: dict, shots: list[dict], work: Path, out_mp4: Path, quality: str = "standard") -> dict:
    """合成 → 响度信息（成片写到 out_mp4）。"""
    from renderers.hyperframes import hf
    work = Path(work).resolve()
    audio = work / "song.m4a"
    src = Path(song["files"]["mix"])
    if not audio.exists() or audio.stat().st_mtime < src.stat().st_mtime:
        subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(src), "-c:a", "aac", "-b:a", "192k",
                        str(audio)], check=True)
    secs = p["sections"]
    shot_list = [{"video": s["video"], "start": sec["start"], "duration": sec["end"] - sec["start"]}
                 for s, sec in zip(shots, secs)]
    words = [{"text": w["text"], "start": w["start"], "end": w["end"], "seg": w.get("line", 0)} for w in song["words"]]
    out_mp4 = Path(out_mp4).resolve()
    hf.compose(shot_list, audio, words, style(), song["duration"], work / "compose", out_mp4, W, H, FPS,
               quality=quality, progress=False)
    return hf.fix_final_loudness(out_mp4)


def make(src: Path, lyrics: str, title: str, work: Path, out_mp4: Path | None = None, trim=None,
         log_dir: Path | None = None, quality: str = "standard") -> Path:
    """一条龙：音频处理 → 导演方案 → 各段动画 → 合成。"""
    from extensions.kidsong import audio as kaudio
    work = Path(work)
    sj = work / "song.json"
    song = json.loads(sj.read_text(encoding="utf-8")) if sj.exists() else None
    if not song or song.get("src") != str(src) or song.get("lyrics") != lyrics or (trim and song.get("region") != list(trim)):
        song = kaudio.process(Path(src), work, lyrics, trim)
    p = plan(song, title, work, log_dir)
    shots = render_all(song, p, work, log_dir)
    out = Path(out_mp4 or work / "final.mp4")
    compose(song, p, shots, work, out, quality)
    return out
