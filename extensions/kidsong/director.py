"""儿歌导演：歌词 → 动画方案（世界观 + 角色表 + 分段）→ 每段 Codex 写 scene.js（kidkit）→ 预检/修复 → 渲染 → 合成卡拉OK成片。

方案 plan.json：
  {title, world, bg, cast:{id:{type, ...外观}}, sections:[{start_line, start, end, scene, action, actors, camera}]}
每段缓存：work/scenes/<hash>/（scene_try*.js、pre*/ 预检截图、final.mp4、layout_warning.txt / FAILED）。
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import threading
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
KIT_VERSION = 3
MODEL = settings.env("KIDSONG_CODEX_MODEL") or None  # 儿歌导演 / 动画师用的模型（空 = Codex 默认）
EFFORT = settings.env("KIDSONG_CODEX_EFFORT") or "high"  # kidkit 改动会让旧脚本出错时 +1（让所有段重新生成）；平常改 kidkit 不影响已出的段
# 各段的 Codex 写稿/修稿全部并行；渲染（HyperFrames 每次自己开多进程截帧）同时最多 RENDERS 个，避免抢 CPU 反而变慢
RENDERS = int(settings.env("KIDSONG_RENDERS") or 3)
_RENDER_SLOTS = threading.Semaphore(RENDERS)


def _render(proj: Path, out: Path) -> None:
    from renderers.hyperframes import hf
    with _RENDER_SLOTS:
        hf.run_render(proj.resolve(), out.resolve())


ANIMALS = ("duck fish frog bird butterfly bunny cat dog bear sheep pig cow horse chick owl monkey elephant lion spider whale "
           "goat rooster hen donkey turkey goose giraffe zebra tiger panda kangaroo penguin polarbear hippo crocodile snake "
           "fox deer squirrel hedgehog mouse raccoon koala sloth rhino camel shark octopus crab turtle starfish dolphin "
           "jellyfish seahorse seal bee ladybug ant caterpillar snail dragonfly firefly parrot swan flamingo peacock eagle "
           "dinosaur unicorn dragon").split()
FRIENDS = ("star moon sun cloud rainbow egg wall bus train car firetruck tractor airplane rocket hotairballoon sailboat "
           "teapot clock cake apple banana strawberry ball balloon book bed spider_web").split()
ROLES = "baby mom dad grandma grandpa teacher farmer chef doctor firefighter police princess prince pirate astronaut builder nurse".split()


def kid_looks() -> str:
    """位图小朋友外观列表（kids_kit/rig/index.json，kind=kid），给导演挑角色。"""
    from extensions.kidsong import scene as _sc
    try:
        idx = json.loads((Path(_sc.KIT).parent / "rig" / "index.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    return "；".join(f"{l['id']}（{'女' if l.get('gender') == 'female' else '男'}{l.get('age', '')}岁，{l.get('description', '')}）"
                    for l in idx.get("looks", []) if l.get("kind", "kid") == "kid")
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
        "story": {"type": "string"},
        "bg": {"type": "string"},
        "cast": {"type": "array", "items": _CAST_ITEM},
        "sections": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "start_line": {"type": "integer"},
                "shot": {"type": "string", "enum": ["wide", "medium", "close"]},
                "scene": {"type": "string"}, "action": {"type": "string"},
                "lyric_actions": {"type": "array", "items": {"type": "string"}},
                "continuity": {"type": "string"},
                "actors": {"type": "array", "items": {"type": "string"}},
                "camera": {"type": "string"},
            },
            "required": ["start_line", "shot", "scene", "action", "lyric_actions", "continuity", "actors", "camera"],
            "additionalProperties": False,
        }},
    },
    "required": ["title", "world", "story", "bg", "cast", "sections"],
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
   - type="kid" 的小朋友（主角，建议 2~3 个；**以东亚小朋友为主**，可以有一个其他肤色的小伙伴）：画风是统一的手绘水彩位图角色，
     外观从下面的 look 里挑（彼此不同、符合歌曲），写进 options_json：{{"look":"mei"}}。可选 look：{looks}
     其他外观字段（skin hair hairColor shirt pants dress top pattern socks bib hat hatColor color age outfit）一律填 ""（dress=false，bib=false，accessories=[]）；role 填 ""。
   - type="person" 的人物（歌里有大人/家人/职业时用，role ∈ {roles}）：如 Old MacDonald → farmer，Baby Shark 一家用 shark，Ten in the Bed 用 bed。
     每个 role 都有固定的手绘水彩位图形象，外观字段一律填 ""（dress=false，bib=false）；男老师 options_json {{"look":"teacher_m"}}，女婴 {{"look":"baby2"}}，婴儿爬 {{"posture":"crawl"}}。
   - 动物 type ∈ {animals}：外观字段填 ""（dress=false，bib=false，accessories=[]）；color 可填主色或 ""（默认色）。
   - 有脸的物件 / 交通工具 type ∈ {friends}（Twinkle Star → star，Humpty Dumpty → egg + wall，Wheels on the Bus → bus，I'm a Little Teapot → teapot，
     Hickory Dickory Dock → clock + mouse）：外观字段填 ""。
   - options_json：该角色的特有参数（JSON 字符串，没有填 "{{}}"），如 shark {{"size":"baby"}}、bus {{"riders":4}}、train {{"cars":3}}、cake {{"candles":5}}、
     baby {{"posture":"crawl"}}、kid {{"glassesColor":"#c46a4a","backpackColor":"#7bb8e8"}}、moon {{"nightcap":true}}。
   - id 用简短英文小写（mia、leo、duck）；desc 一句中文说明。
   - 歌词里出现的人物/动物/物件优先用上并放进角色表（保证每段外观一致）；工具包没有的东西不要放进角色表，在分段的 scene 里描述，由动画师自己画。
4. story：整支 MV 的小故事（2~4 句：开始 → 发展 → 结尾），让每段之间有前因后果，而不是同一个画面重复。
   例：Row Row Row Your Boat → 早上从岸边出发 → 顺流而下经过鸭子、小桥、瀑布边的彩虹 → 傍晚船靠岸、孩子们在船里睡着做梦。
   有“移动”的歌（划船、坐车、走路、飞）要定好前进方向（如船一直从左往右顺水而下），整支 MV 保持同一个方向，背景跟着向后卷动。
5. sections：把歌曲分成 {nmin}~{nmax} 段，每段 5~12 秒，按歌词意思切（一段通常 1~4 行）：
   - start_line：这一段从第几行歌词开始（第一段必须是 0，严格递增）；第一段从 0 秒开始（含前奏），最后一段到歌曲结束（含尾奏）。
   - shot：景别。wide 全景（交代环境，角色约占画高 15~25%）、medium 中景（角色上半身/全身占画高 30~45%）、close 近景（一两个角色的头和上身占画高 50% 以上）。
     整支 MV 要有景别变化：开头一般 wide，之后 medium / close 交替，不要连续三段同一个景别。
   - scene：这一段的画面（地点、前中后景元素、角色在画面哪里，2~3 句，具体到能画；画面要饱满，不要大片空白）。
   - action：角色在做什么、怎么跟着节拍动（2~3 句）。
   - lyric_actions：**逐行/逐个关键词**写“歌词 → 画面上马上发生的事”，让孩子看画面就懂英文意思（这是学英文儿歌，画面必须表现词义）：
     例 "row, row, row → 孩子们每唱一个 row 就整齐地划一桨（共 3 桨，对准词）"、"gently down the stream → 船顺着水流慢慢漂，水面有向前流动的波纹和小箭头状涟漪"、
     "merrily → 孩子们笑着拍手、鸭子跟着摇摆、水花和音符弹出来"、"dream → 天上的云变成梦泡泡，泡泡里出现星星和月亮"。没有歌词的段写前奏/间奏要做的事。
   - continuity：和上一段的衔接（同一条船继续顺流而下、换到更近的景别、时间从早上到中午等；第一段写开场怎么入画）。
   - actors：这一段出场的角色 id（来自 cast）。
   - camera：镜头（固定 / 慢慢推近 / 跟着船平移 等，一句；移动的东西镜头跟拍时背景要卷动）。
   - 重复的歌词段（轮唱、第二遍）要换一种演法（不同景别、故事推进到新地点、加新元素、角色轮流唱），不要和前面一模一样。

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
                                lines=_lines_text(song), animals=" ".join(ANIMALS), friends=" ".join(FRIENDS), roles=" ".join(ROLES), looks=kid_looks(),
                                nmin=max(2, round(dur / 12)), nmax=max(3, round(dur / 6)))
    res = codex.run_json(prompt, PLAN_SCHEMA, effort=EFFORT, model=MODEL, timeout=900, log_dir=log_dir, tag="kid_plan")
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
    defaults = {"shot": "medium", "lyric_actions": [], "continuity": ""}
    return {"title": p["title"], "world": p["world"], "story": p.get("story", ""), "bg": p.get("bg", ""), "cast": cast,
            "sections": [{k: s.get(k, defaults.get(k)) for k in ("start_line", "shot", "scene", "action", "lyric_actions",
                                                                  "continuity", "actors", "camera")} for s in p["sections"]]}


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
    return {"_key": key, "title": res["title"] or title, "world": res["world"], "story": res.get("story", ""),
            "bg": res["bg"] or "#bfe9ff", "cast": cast, "sections": secs}


def revise(song: dict, p: dict, feedback: str, work: Path, log_dir: Path | None = None) -> dict:
    """按修改意见改方案；旧方案存 versions/ 可撤销。"""
    from extensions.llm import codex
    if not feedback.strip():
        raise ValueError("修改意见是空的")
    base = PLAN_PROMPT.format(title=p["title"], dur=song["duration"], tempo=song.get("tempo") or 100,
                              lines=_lines_text(song), animals=" ".join(ANIMALS), friends=" ".join(FRIENDS), roles=" ".join(ROLES), looks=kid_looks(),
                              nmin=max(2, round(song["duration"] / 12)), nmax=max(3, round(song["duration"] / 6)))
    prompt = base + "\n\n" + REVISE_PROMPT.format(feedback=feedback.strip(),
                                                   cur=json.dumps(_plan_for_prompt(p), ensure_ascii=False, indent=1))
    res = codex.run_json(prompt, PLAN_SCHEMA, effort=EFFORT, model=MODEL, timeout=900, log_dir=log_dir, tag="kid_revise")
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

故事：{story}

## 这一段（第 {idx}/{total} 段，时长 {dur:.2f} 秒，t 从 0 到 {dur:.2f}）
景别：{shot}
画面：{scene}
动作：{action}
歌词 → 画面（必须做到，并对准下面的词时间）：
{lyric_actions}
衔接：{continuity}
出场角色：{actors}
镜头：{camera}
本段歌词（本段时间，秒）：
{lines}
逐词时间（本段时间，秒；动作要卡在这些时间点上，例如唱到 row 的那一刻正好划下一桨）：
{words}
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
3. 构图：竖屏 1080×1920。**先铺满背景**（K.sky 或自己画的整屏背景 + 地面/水面延伸到画面底部，不能露出空白），远景/中景/近景分层，
   画面要饱满：上方天空有云/太阳/飞鸟，中部是主体，下方（歌词区上面）有前景（水面波纹、草丛、花、小动物），不要大片空白。
   按景别定大小：wide 角色占画高 15~25%，medium 30~45%（小朋友 scale≈1.2~1.6），close 50% 以上（scale≈2~2.6，可以只露上半身）。
   主体放在画面中部（脸的 y 在 500~{face_max}），
   **脸不能进入底部歌词区 y > {cap_top}**；几个小朋友之间头不要重叠（左右间距 ≥ 260px × scale）。
4. 动作要对：歌词说什么就演什么，动作是真实的样子。**人物动作一律用编排方法在 build 里按时间登记**，工具包负责关节、步态、坐姿、握桨、接触：
   走位 `walkTo / path`、转身 `turn`、动作 `act(name, t0, t1)`（wave clap point cheer jump dance1 touch_head… 见动作名表）、
   坐 `sitOn(chair|"ground")` / 起身 `standUp`、躺 `lieDown` + `act("sleep")` / `wake`、牵手 `K.holdHands`、并排 `K.row`、椅子 `K.seats`、
   坐船 `boat.seat(kid, i, {{at, count, ...}})` + 划桨 `boat.row(t0, t1, {{...}})`（**不要自己画船装人**）、递物 `pickUp / give`。
   **不要**用 pose / set({{armL…}}) / reach 逐帧摆关节（附录里的低层写法只在编排方法确实做不到时用）。动作的 t0 对准逐词时间里那个词。
   **人物只能这样用**：K.actor(id) 建；大小只用 set({{s}}) 等比缩放；不要把角色 root 放进自己建的带 scale/clipPath/filter/mask 的组里
   （非等比缩放会把人拉长压扁，自检会报错）。
   **移动类场景必须真的在移动**：船/车/人沿 continuity 里的方向前进，背景分层视差卷动（远景慢、近景快），水面波纹顺流移动；镜头跟主体时用 K.camera（注意图层视差系数）。
5. 一直在动：唱歌的角色每帧 `sing(t)` + `autoBlink(t)`（返回函数里只放这些和背景动画）；动作之间不要留超过 1 秒的空档（可用 nod / sway / clap 填），
   背景也要有缓慢的动（云飘、水波、太阳转、星星闪、花草摇）；不能有静止超过 1 秒的画面。
6. 出场用缓动（K.span + 位移/缩放/淡入），段首 0.3 秒内主角就要在画面里；动作幅度适合幼儿观看：清楚、可爱、不吓人。
7. 渲染前会自动检查：脚本报错、角色出画、太小、脸进歌词区、头互相重叠；之后还会截图让导演看画面是否符合本段要求 —— 都会让你修改。

## kidkit 说明
{kit}

## 镜头模板（都已通过预检。先挑最接近本段的一个做骨架：换背景、换角色 id、把动作时间对准本段逐词时间、按景别调 s；
## 模板里的站位间距、构图阈值、镜头跟随写法照着用。时长按本段改，超出本段的动作删掉）
{recipes}

只输出 JSON：{{"plan": "一句话说明这段怎么演", "code": "完整 scene.js 代码"}}。
"""

REVIEW_SCHEMA = {"type": "object", "properties": {"ok": {"type": "boolean"}, "problems": {"type": "array", "items": {"type": "string"}}},
                 "required": ["ok", "problems"], "additionalProperties": False}

REVIEW_PROMPT = """你是儿童英文儿歌 MV 的导演，在审一段动画的截图（附图按时间顺序：{times}）。这是给 2~6 岁孩子学英文的，画面必须表现歌词意思。

这一段的要求：
景别：{shot}
画面：{scene}
动作：{action}
歌词 → 画面：
{lyric_actions}
截图时刻正在唱：{sung}

逐张检查，只挑会让观众觉得“不对/难看/看不懂”的**明显问题**；眼神方向、表情细节、动作再丰富一点之类的润色建议不要提（那种情况 ok=true）：
1. 动作是否就是歌词说的事，而且姿势真实（划船要坐在船里双手握桨、桨叶入水、船在前进；坐着不能看起来像站着；走路腿要交替……），有没有手脚断开/错位、人被拉长压扁、道具飘在空中；
2. 景别和角色大小是否符合要求，主体是否清楚；构图是否饱满（有没有大片空白、元素挤成一团或被切掉）；
3. 有没有穿帮：角色互相遮脸、身体部件断开/缺失、物体穿过角色、画面边缘露底色、角色进入底部歌词区（y>1500 左右）；
4. 场景是否符合画面描述和世界观。
ok=true 表示可以直接用；否则 problems 列出具体问题和改法（写清是哪张图、哪个角色/物体、该怎么改），最多 6 条。只输出 JSON。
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


def _kit_doc() -> str:
    """写稿用的 kidkit 说明：去掉“位图 look 一览”（角色表里已定好 look，导演挑角色时另有列表），省约 4 KB 提示词。"""
    import re
    doc = (HERE / "kidkit_api.md").read_text(encoding="utf-8")
    return re.sub(r"### 位图 look 一览\n.*?(?=\n### )", "", doc, flags=re.S)


def _recipes() -> str:
    """recipes/*.js：常用镜头模板（新编排写法、已过预检），整段放进写稿提示词。"""
    out = []
    for f in sorted((HERE / "recipes").glob("*.js")):
        out.append(f"### {f.stem}\n```js\n{f.read_text(encoding='utf-8').strip()}\n```")
    return "\n\n".join(out)


def _cast_text(cast: dict) -> str:
    out = []
    for cid, c in cast.items():
        attrs = ", ".join(f"{k}={v}" for k, v in c.items() if k not in ("desc",))
        out.append(f"- {cid}：{c.get('desc', '')}（{attrs}）")
    return "\n".join(out)


def _review(sec: dict, part: dict, dur: float, shots: Path, log_dir: Path | None, idx: int) -> list[str]:
    """截图交给 Codex 对照本段要求看一遍；返回问题列表（空 = 通过；审查本身失败也当通过）。"""
    from extensions.llm import codex
    imgs = sorted(Path(shots).glob("*.png"))
    if not imgs:
        return []
    times = [dur * k for k in (0.15, 0.5, 0.85)][:len(imgs)]

    def sung(t):
        ln = next((l["text"] for l in part["lines"] if l["start"] - 0.2 <= t <= l["end"] + 0.4), "（间奏）")
        return f"{t:.1f}s「{ln}」"
    try:
        res = codex.run_json(REVIEW_PROMPT.format(
            times="、".join(f"{t:.1f}s" for t in times), shot=sec.get("shot") or "medium", scene=sec["scene"],
            action=sec["action"], lyric_actions="\n".join(f"- {a}" for a in sec.get("lyric_actions") or []) or "（无）",
            sung="；".join(sung(t) for t in times)), REVIEW_SCHEMA, images=imgs, effort="medium", model=MODEL, timeout=600,
            log_dir=log_dir, tag=f"kid_review{idx}")
    except Exception as e:  # noqa: BLE001
        logger.warning(f"[kidsong] 第 {idx + 1} 段画面审查失败（跳过）：{e}")
        return []
    probs = [] if res.get("ok") else [x for x in res.get("problems") or [] if x.strip()][:6]
    if probs:
        logger.info(f"[kidsong] 第 {idx + 1} 段画面审查：{len(probs)} 个问题")
    return probs


def _section_key(p: dict, sec: dict, part: dict, dur: float) -> str:
    return hashlib.md5(json.dumps([p["world"], p["cast"], p.get("bg"), sec.get("scene"), sec.get("action"),
                                   sec.get("actors"), sec.get("camera"), sec.get("shot"), sec.get("lyric_actions"),
                                   sec.get("continuity"), p.get("story"), part["lines"], round(dur, 2), cap_top(), KIT_VERSION],
                                  ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]


def render_section(song: dict, p: dict, idx: int, work: Path, log_dir: Path | None = None,
                   force: bool = False) -> dict:
    """生成并渲染第 idx 段 → {video, dir, plan, warning}。"""
    from extensions.llm import codex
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
            _render(proj, final)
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
        story=p.get("story") or "（无）", shot={"wide": "全景 wide", "medium": "中景 medium", "close": "近景 close"}.get(sec.get("shot"), "中景 medium"),
        lyric_actions="\n".join(f"- {a}" for a in sec.get("lyric_actions") or []) or "（按歌词自行设计）",
        continuity=sec.get("continuity") or "（无）",
        words=" ".join(f"{w['text']}@{w['start']:.2f}" for w in part["words"]) or "（无）",
        lines="\n".join(f"[{l['start']:.1f}–{l['end']:.1f}] {l['text']}" for l in part["lines"]) or "（这段是前奏/间奏，没有歌词）",
        neighbors=("\n（衔接参考）" + "；".join(nb)) if nb else "",
        face_max=ct - 80, cap_top=ct,
        kit=_kit_doc(),
        recipes=_recipes())
    res = codex.run_json(prompt, SCENE_SCHEMA, effort=EFFORT, model=MODEL, timeout=900, log_dir=log_dir, tag=f"kid_scene{idx}")
    code, how = res["code"], res.get("plan", "")
    proj = d / "proj"
    palette = {"bg": p.get("bg") or "#bfe9ff"}
    last_err, layout_only, reviews = "", False, 0
    tries = 4
    for attempt in range(tries):
        (d / f"scene_try{attempt}.js").write_text(code, encoding="utf-8")
        try:
            kscene.check_code(code)
            kscene.project(proj, code, part, p["cast"], palette, dur, W, H, cap_top=ct)
            issues = kscene.preflight(proj, dur, W, H, shots=d / f"pre{attempt}")
            if not issues and reviews < 2 and attempt < tries - 1:
                reviews += 1
                problems = _review(sec, part, dur, d / f"pre{attempt}", log_dir, idx)
                if problems:
                    issues = ["画面审查：" + x for x in problems]
            if not issues:
                last_err = ""
                break
            last_err, layout_only = "布局检查：\n" + "\n".join(issues[:12]), True
        except RuntimeError as e:
            last_err, layout_only = str(e), False
        logger.info(f"[kidsong] 第 {idx + 1} 段第 {attempt + 1} 次预检未通过：{last_err.splitlines()[0][:120]}")
        if attempt == tries - 1:
            break
        res = codex.run_json(prompt + "\n\n" + FIX_PROMPT.format(dur=dur, err=last_err[-3000:], code=code), SCENE_SCHEMA,
                             effort=EFFORT, model=MODEL, timeout=900, log_dir=log_dir, tag=f"kid_scene{idx}_fix{attempt + 1}")
        code, how = res["code"], res.get("plan", how)
    if last_err and not layout_only:
        (d / "FAILED").write_text(last_err[-2000:], encoding="utf-8")
        raise RuntimeError(f"第 {idx + 1} 段动画失败：{last_err[-300:]}")
    if last_err:
        (d / "layout_warning.txt").write_text(last_err, encoding="utf-8")
        logger.warning(f"[kidsong] 第 {idx + 1} 段仍有布局问题，照常出片")
    (d / "plan.txt").write_text(how, encoding="utf-8")
    ok_code.write_text(code, encoding="utf-8")
    _render(proj, final)
    kit_file.write_text(kit_hash)
    return {"video": str(final), "dir": str(d), "warning": bool(last_err)}


def render_all(song: dict, p: dict, work: Path, log_dir: Path | None = None, workers: int | None = None,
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

    workers = workers or min(8, max(1, len(idxs)))  # 默认所有段同时写稿（渲染另由 _RENDER_SLOTS 限流）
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
