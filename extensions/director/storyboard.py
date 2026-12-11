"""分镜生成：主题 + 剧本 + 风格 → 分镜 JSON（经 codex exec）。"""
from __future__ import annotations

import json
from pathlib import Path

from loguru import logger

from extensions import catalog, settings
from extensions.llm import codex

LANG_NAME = {"zh": "简体中文普通话", "en": "English"}


def _read(name: str) -> str:
    return (settings.PROMPT_DIR / name).read_text(encoding="utf-8")


def _fill(tpl: str, **kw) -> str:
    for k, v in kw.items():
        tpl = tpl.replace("{" + k + "}", str(v))
    return tpl


def build_prompt(topic: str, playbook: dict, style: dict, lang: str = "zh",
                 examples: list[dict] | None = None, research: dict | None = None, cast: str | None = None,
                 source: str | None = None, duration: int | None = None) -> str:
    sp = playbook.get("speech", {})
    pace = playbook.get("pacing", {}).get("shot_seconds", {})
    dur = playbook.get("duration", {})
    if lang == "zh":
        speed = f"中文约 {sp.get('zh_chars_per_sec', 4)} 字/秒"
        hook_limit = f"≤ {int(sp.get('zh_chars_per_sec', 4) * playbook.get('pacing', {}).get('hook_max_seconds', 3))} 个字"
    else:
        speed = f"English about {sp.get('en_words_per_sec', 2.5)} words/sec"
        hook_limit = f"≤ {int(sp.get('en_words_per_sec', 2.5) * playbook.get('pacing', {}).get('hook_max_seconds', 3))} words"
    tools = usable_tools(playbook, cast, bool(source))
    ex = ""
    if examples:
        ex = "## 参考示例（同类内容中用户标记“满意”的分镜，学习其节奏和写法，不要照抄内容）\n" + "\n".join(
            "```json\n" + json.dumps(e, ensure_ascii=False)[:4000] + "\n```" for e in examples[:2])
    research_rule = ""
    if research:
        research_rule = ("\n只允许使用下面“事实清单”中的事实，清单没有的不要写；sources 照抄清单来源。\n"
                         "```json\n" + json.dumps(research, ensure_ascii=False)[:6000] + "\n```")
    return _fill(
        _read("storyboard.md"),
        topic=topic, lang_name=LANG_NAME.get(lang, lang), playbook_yaml=catalog.dump_yaml({k: v for k, v in playbook.items() if k != "duration"}),
        style_id=style["id"], style_brief=style.get("hyperframes_brief", style.get("description", "")),
        hook_limit=hook_limit, duration_rule=duration_rule(dur, duration, playbook.get("explain")), speed_rule=speed,
        explain_rules=_read(f"explain_{explain_mode(playbook)}.md").strip(), shot_min=pace.get("min", 3),
        shot_max=pace.get("max", 9), tools=", ".join(tools), research_rule=research_rule,
        genre=playbook["id"], tool_specs=tool_specs(tools), examples=ex, cast_rule=cast_rule(cast, lang) + ("\n" + source if source else ""),
    )


def explain_mode(playbook: dict) -> str:
    """讲解方式：evidence（新闻/专业：证据画面）或 knowledge（知识：找认得的形象）。"""
    return "evidence" if playbook.get("explain") == "evidence" else "knowledge"


def duration_rule(dur: dict, duration: int | None, mode: str | None = None) -> str:
    """时长规则：用户定了就照做；否则由大模型按内容判断，没有上限。"""
    if not duration and mode == "evidence":
        return (f"由你按查证到的事实判断：把这件事讲清楚为止，事实少就短，不要为了凑时长加没有出处的内容。"
                f"这类内容常见 {dur.get('min', 30)}–{dur.get('max', 75)} 秒（约 {dur.get('target', 50)} 秒），只是参考，没有上限。")
    if duration:
        return (f"用户指定总口播约 {int(duration)} 秒（允许 ±10%）。内容按这个长度安排：时间长就多举例子、把步骤拆细，"
                "时间短就只讲最核心的一两件事，不要硬塞。")
    return (f"由你按内容判断，讲清楚为止：不注水，也不要为了短而每句都点到为止。这类内容常见 {dur.get('min', 30)}–{dur.get('max', 60)} 秒"
            f"（约 {dur.get('target', 45)} 秒），但这只是参考，没有上限——简单的知识点 30–60 秒，"
            "需要一步步拆解的原理可以 2–5 分钟，内容确实多的可以更长。")


def estimate_seconds(sb: dict, playbook: dict, lang: str) -> float:
    """按剧本语速估算口播总时长（秒）。"""
    sp = playbook.get("speech", {})
    if lang == "zh":
        n = sum(len([c for c in seg.get("narration", "") if c.strip() and c not in "，。！？、；：,.!?;:“”\"'（）()"]) for seg in sb["segments"])
        return n / float(sp.get("zh_chars_per_sec", 4))
    n = sum(len(seg.get("narration", "").split()) for seg in sb["segments"])
    return n / float(sp.get("en_words_per_sec", 2.5))


def usable_tools(playbook: dict, cast: str | None = None, source: bool = False) -> list[str]:
    """剧本允许的工具 ∩ 已实现的工具；保证至少有 motion。选了角色组时加上 duo（双人画面）。"""
    from extensions.visuals import available_tools
    from extensions.visuals.base import tool_ready
    avail = set(available_tools())
    tools = [t for t in (playbook.get("visual_tools_allowed") or ["motion"]) if t in avail and tool_ready(t)[0]
             and t not in ("duo", "solo")]
    if cast and "duo" in avail:
        from extensions.characters import rig
        if not rig.is_solo(cast):  # 单人出演没有双人画面
            tools.append("duo")
        if rig.has_poses(cast) and "solo" in avail:
            tools.append("solo")
    if source and "source" in avail:  # 上传了带画面的视频：可以直接用原视频画面
        tools.insert(0, "source")
    return tools if "motion" in tools else tools + ["motion"]


def _pose_brief(cast: str) -> str:
    from extensions.characters import rig
    if not rig.has_poses(cast):
        return ""
    c = rig.load(cast)
    names = rig.pose_names(cast, next(iter(c["characters"])))
    order = c.get("stage_order") or list(c["characters"])
    stage = f"duo 站位从左到右：{'、'.join(order)}（指向对方时左边的人用 point-right，右边的人用 point-left）。"
    return ("   - 可用姿势（duo 的 poses、solo 的 pose）：" + "；".join(f"{k}={v}" for k, v in names.items())
            + "。" + stage + "姿势要配合台词：讲解时指向对方或指向内容，提问/惊叹用 surprised，平时 idle。\n")


def cast_rule(cast: str | None, lang: str = "zh") -> str:
    """角色组规则（写进分镜提示词第 12 条）。"""
    if not cast:
        return "12. 每个镜头的 speaker 填空字符串。"
    from extensions.characters import rig
    c = rig.load(cast)
    ids = "、".join(f'"{k}"' for k in c["characters"])
    if rig.is_solo(cast):
        k, v = next(iter(c["characters"].items()))
        poses = ("   - 可用姿势（solo 的 pose）：" + "；".join(f"{a}={b}" for a, b in rig.pose_names(cast, k).items())
                 + "。姿势要配合台词：讲解时指向内容，惊叹用 surprised，平时 idle。\n") if rig.has_poses(cast) else ""
        return (f"12. 本条视频由「{v.get('name', k)}」一个人出镜讲解：\n{rig.prompt_brief(cast)}\n"
                f'   - 每个镜头的 speaker 都填 "{k}"；narration 就是 TA 对观众说的话，用第一人称、符合人设，'
                "像面对面给观众讲（可以自问自答、用“你”称呼观众），不要出现其他角色。"
                "台词里不要提“画面/镜头/图/这张图”之类的制作用语，直接讲内容（可以说“你看”“想象一下”）。\n"
                + poses +
                ("   - 钩子镜头和结尾镜头用 solo（角色全身出镜）；" if rig.has_poses(cast) else "   - ")
                + "中间讲解镜头用其他工具展示内容，角色头像会自动出现在画面右下角，visual_spec 的内容不要放在右下角。\n"
                "   - solo 镜头最多占全部镜头的 1/3。")
    return (f"12. 本条视频由角色组出演，用他们的对话来讲：\n{rig.prompt_brief(cast)}\n"
            f"   - 每个镜头的 speaker 必须是 {ids} 之一，一个镜头只有一个人说话；narration 就是这个角色说的话，"
            "用第一人称、符合人设，可以互相称呼（如“姐姐”“弟弟”），有问有答、有惊讶有恍然大悟。"
            "台词里不要提“画面/镜头/图/这张图”之类的制作用语，直接讲内容（可以说“你看”“想象一下”）。\n"
            + _pose_brief(cast) +
            "   - 钩子镜头和结尾镜头用 duo（双人画面）；角色单独的强烈反应（惊讶、追问、总结）可以用 solo；中间讲解镜头用其他工具展示内容，"
            "说话人的头像会自动出现在画面右下角，visual_spec 的内容不要放在右下角。\n"
            "   - duo + solo 镜头合计最多占全部镜头的 1/3。")


def tool_specs(tools: list[str]) -> str:
    out = []
    for t in tools:
        f = settings.PROMPT_DIR / "tools" / f"{t}.md"
        if f.exists():
            out.append(f.read_text(encoding="utf-8").strip())
    return "\n".join(out)


def normalize(sb: dict, allowed_tools: list[str]) -> dict:
    """visual_spec_json → visual_spec；修正非法工具；补 id。"""
    # 慢工具的数量上限随时长放大（按每分钟计）
    mins = max(1.0, float(sb.get("target_seconds") or sum(float(x.get("duration_hint") or 0) for x in sb["segments"]) or 60) / 60)
    lim_3d, lim_math, lim_img = round(2 * mins), round(3 * mins), round(4 * mins)
    machine_used = False
    math_used = 0
    three_used = 0
    image_used = 0
    chars = []
    if sb.get("cast"):
        from extensions.characters import rig
        chars = list(rig.load(sb["cast"])["characters"])
    for i, seg in enumerate(sb["segments"]):
        seg["id"] = seg.get("id") or f"s{i + 1:02d}"
        # 角色：没有角色组时清空；有角色组但 speaker 不对时轮流分配
        if chars:
            if seg.get("speaker") not in chars:
                seg["speaker"] = chars[i % len(chars)]
        else:
            seg["speaker"] = ""
        raw = seg.pop("visual_spec_json", "") or "{}"
        try:
            seg["visual_spec"] = json.loads(raw)
        except json.JSONDecodeError:
            logger.warning(f"[storyboard] {seg['id']} visual_spec_json 解析失败，改用 motion 卡")
            seg["visual_spec"] = {}
        if seg.get("visual_tool") not in allowed_tools:
            seg["visual_tool"] = "motion"
        # machine 很慢：每条视频只保留第一个，其余改用它们自带的 diagram（没有就 motion）
        if seg["visual_tool"] == "machine":
            if machine_used:
                d = seg["visual_spec"].get("diagram")
                seg["visual_tool"] = "diagram" if d and "diagram" in allowed_tools else "motion"
            machine_used = True
        # scene3d 每镜要几分钟：最多 2 个，超出的改 math（spec 同样是 goal/beats）
        if seg["visual_tool"] == "scene3d":
            three_used += 1
            if three_used > lim_3d:
                seg["visual_tool"] = "math" if "math" in allowed_tools else "motion"
        # math 每镜要几分钟：最多 3 个，超出的改 diagram/motion
        if seg["visual_tool"] == "math":
            math_used += 1
            if math_used > lim_math:
                d = seg["visual_spec"].get("diagram")
                seg["visual_tool"] = "diagram" if d and "diagram" in allowed_tools else "motion"
        # ai_image（生图约 1 分钟、耗额度）：最多 4 个，超出的改文字卡
        if seg["visual_tool"] == "ai_image":
            image_used += 1
            if image_used > lim_img:
                seg["visual_tool"] = "motion"
        if seg["visual_tool"] == "motion" and not seg["visual_spec"].get("heading") \
                and not seg["visual_spec"].get("items"):
            seg["visual_spec"].setdefault("layout", "card")
            seg["visual_spec"]["heading"] = seg.get("on_screen_text") or seg["narration"][:16]
    return sb


def generate(topic: str, playbook_id: str, style_id: str | None = None, lang: str = "zh",
             log_dir: Path | None = None, examples: list[dict] | None = None,
             research: dict | None = None, cast: str | None = None, source: str | None = None,
             duration: int | None = None) -> dict:
    pb = catalog.playbook(playbook_id)
    st = catalog.style(style_id or pb.get("default_style"))
    prompt = build_prompt(topic, pb, st, lang, examples, research, cast, source, duration)
    schema = json.loads((settings.SCHEMA_DIR / "storyboard.schema.json").read_text(encoding="utf-8"))
    sb = run(prompt, schema, pb, lang, duration, log_dir, "storyboard")
    sb["genre"], sb["style"], sb["lang"] = pb["id"], st["id"], lang
    if cast:
        sb["cast"] = cast
    return normalize(sb, usable_tools(pb, cast, bool(source)))


def _timeout(seconds: float) -> int:
    """长视频分镜输出多：按目标时长放宽超时。"""
    return int(min(2400, max(600, 600 + 4 * (seconds - 90))))


def run(prompt: str, schema: dict, pb: dict, lang: str, duration: int | None, log_dir, tag: str) -> dict:
    """写分镜；用户定了时长而口播长度偏差 > 25% 时，带上偏差重写一次。"""
    sb = codex.run_json(prompt, schema, effort="medium", log_dir=log_dir, tag=tag, timeout=_timeout(duration or 90))
    est = estimate_seconds(sb, pb, lang)
    if duration and abs(est - duration) > 0.25 * duration:
        logger.info(f"[storyboard] 口播约 {est:.0f}s，要求 {duration}s，重写一次")
        fix = (f"\n\n## 上一版的问题\n上一版口播按语速估算约 {est:.0f} 秒，但用户要求约 {duration} 秒。"
               + ("请增加例子和拆解步骤（多加镜头），把内容讲透。" if est < duration else "请删掉次要内容、合并镜头，只留最核心的。")
               + "其余要求不变，输出完整的新分镜。")
        sb2 = codex.run_json(prompt + fix, schema, effort="medium", log_dir=log_dir, tag=tag + "_len", timeout=_timeout(duration))
        if abs(estimate_seconds(sb2, pb, lang) - duration) < abs(est - duration):
            sb, est = sb2, estimate_seconds(sb2, pb, lang)
    if duration:
        sb["target_seconds"] = int(duration)
    sb["duration_auto"] = not duration
    sb["estimated_seconds"] = round(est)
    return sb
