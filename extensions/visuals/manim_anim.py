"""math：Manim 数学/物理动画（公式推导、几何作图、函数图像、向量、概率……）。

导演在分镜里描述“要演示什么”（goal + beats），渲染时由 Codex 写一个 Manim 场景脚本，
本机渲染；报错会把错误发回 Codex 修复（最多 2 次）。结果按 spec/时长/风格/尺寸缓存在 storage/ext/_manim/<hash>/。
公式：有 LaTeX（vendor/TinyTeX 或 .env LATEX_DIR）用 Manim 原生 MathTex；没有则用 manim_kit 里基于 matplotlib 的替代实现。
失败 → 降级 diagram（spec.diagram）→ motion。

visual_spec:
  kicker / heading / highlight / note   面板文字（标题画在动画上方，动画里不要重复标题）
  goal: 这一镜要让观众看懂什么（1~3 句，具体）
  beats: ["按时间顺序的画面步骤", ...]（3~6 步）
  formulas: ["要出现的公式（LaTeX，纯英文/符号）", ...]（可空）
  diagram: 降级用的 SeeCode spec（可选）
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
from pathlib import Path

from loguru import logger

from extensions import settings
from extensions.visuals.base import SkipTool, register

CACHE = settings.STORAGE / "_manim"
CHECK_V = 3  # manim_kit 布局检查变严时 +1，让旧缓存按新检查重做
KIT_DOC = (Path(__file__).with_name("manim_kit.py")).read_text(encoding="utf-8").split('"""')[1]

SCHEMA = {
    "type": "object",
    "properties": {"code": {"type": "string"}, "plan": {"type": "string"}},
    "required": ["code", "plan"],
    "additionalProperties": False,
}

PROMPT = """你是 Manim Community v0.22 动画师。请写一个完整的 Python 场景脚本，做竖屏短视频里的一个数学/原理动画镜头。

## 这一镜要演示
目标：{goal}
画面步骤（按时间顺序）：
{beats}
会用到的公式：{formulas}
画面上方已经有标题「{heading}」（由别的程序画），动画里**不要再写这个标题**。
语言：{lang_name}（画面里的说明文字用这个语言，越少越好，每条 ≤ 12 个字）。

## 画布
- 分辨率 {w}×{h} 像素；Manim 坐标宽 {fw:.2f} × 高 {fh:.2f} 单位，原点在中心。所有物体必须完整留在画面内（用 fit() 兜底）。
- 背景色用 PAL["card"]（脚本开头 self.camera.background_color = PAL["card"]）。
- 配色以 PAL 为主：INK（主文字/线条）MUTED（次要）ACCENT（重点）ACCENT2（第二重点）。
  内容本身就有颜色含义时（红光/蓝光/彩虹色、红细胞、绿叶……）必须用对应的真实颜色（RED、BLUE、GREEN、YELLOW、PURPLE 等），
  并和口播说的颜色一致。
- 总时长必须是 {dur:.1f} 秒：所有 self.play 的 run_time 与 self.wait 加起来 = {dur:.1f}（误差 ≤ 0.3 秒）。
  节奏：前 0.3 秒内就要有东西出现；关键步骤之间留 0.3~0.6 秒停顿；最后至少停 0.8 秒让观众看清结论。

## 必须遵守
1. 第一行写 `from extensions.visuals.manim_kit import *`（它已经 `from manim import *`），场景类名必须是 `Shot(Scene)`。
{formula_rule}
3. 中文/说明文字一律用 Txt(文字, size, color)（微软雅黑）；不要直接用 Text/Paragraph/MarkupText/Tex 写中文。
4. 字要大：主公式 font_size 64~110，图上的字母/数值标注 36~56，说明文字 size ≥ 34，线宽 ≥ 4。宁可少而大，不要挤。
   图形要占满画面：主图形宽度至少占画面宽的 60%。标注放在图形外侧（next_to + buff≥0.15），不要压在别的字上。
5. 渲染时会自动检查：文字互相重叠、同一行文字间距 < 10 像素、文字高度 < 22 像素、物体超出画面，都会判失败。
   坐标轴刻度标签少而短（≤ 4 个，必要时只标首尾），所以每个新物体出现前先算好位置，
   画面放不下就先 FadeOut 旧的，或把整组 VGroup 用 fit() 缩小、arrange(DOWN) 排好再出现。
6. 只用 2D：Scene、Axes、NumberPlane、NumberLine、Polygon、Circle、Line、Arrow、Vector、Dot、Brace、ValueTracker、always_redraw 等。
   不要用 ThreeDScene、ImageMobject、SVGMobject（除 kit 外）、外部文件、网络、随机数（要随机就固定种子）。
7. 不要 import os / subprocess / sys，不要读写文件。

## kit 说明
{kit}

只输出 JSON：{{"plan": "一句话说明镜头怎么演", "code": "完整脚本"}}。
"""

RULE_MATHTEXT = r"""2. 本机没有 LaTeX。公式用 MathTex(...)（kit 里的替代实现），只写 matplotlib mathtext 支持的语法：
   \frac \sqrt 上下标 希腊字母 \sum \int \prod \lim \infty \cdot \times \le \ge \ne \approx \to \pm \left( \right) \mathrm{} \vec{}。
   不要用 \text、\begin{...}、\boxed、\cancel、\color、\underbrace 等，公式里不要写中文。
   多段写法会紧挨着拼成一个式子（段之间没有空格），两个独立公式/条件要分别建 MathTex 再 arrange 排开。
   多段写法 MathTex("a^2", "+", "b^2") 可以按下标取各段做变色/变换（TransformMatchingTex 不可用，用 TransformMatchingShapes 或 ReplacementTransform）。"""

RULE_LATEX = r"""2. 本机有 LaTeX（Manim 原生 MathTex/Tex）。公式里不要写中文（中文用 Txt）；英文说明可用 \text{}。
   可以用 amsmath 常用写法（\begin{bmatrix}、\underbrace、\boxed、\dfrac 等）；不要用 \cancel 等需要额外宏包的命令。
   多段写法 MathTex("a^2", "+", "b^2") 可按下标取段做变色；推导变形优先用 TransformMatchingTex。
   两个独立公式/条件要分别建 MathTex 再 arrange 排开。"""

FIX = """上一次的脚本渲染失败了。请修正后输出完整的新脚本（同样的 JSON 格式），保持原来的演示内容和总时长 {dur:.1f} 秒。

错误信息（末尾）：
```
{err}
```

上一次的脚本：
```python
{code}
```
"""

_BANNED = re.compile(r"^\s*(import|from)\s+(os|subprocess|sys|shutil|socket|requests|urllib)\b|\bopen\(|__import__|eval\(|exec\(",
                     re.M)


def ready() -> tuple[bool, str]:
    try:
        import manim  # noqa: F401
        import matplotlib  # noqa: F401
    except Exception as e:  # pragma: no cover
        return False, f"未安装 Manim/matplotlib：{e}"
    return True, ""


def _env(palette: dict, cache: Path, check: bool = True) -> dict:
    env = dict(os.environ)
    env["PYTHONPATH"] = str(settings.ROOT) + os.pathsep + env.get("PYTHONPATH", "")
    env["PATH"] = str(Path(settings.ffmpeg()).parent) + os.pathsep + env.get("PATH", "")
    env["PYTHONIOENCODING"] = "utf-8"
    tex = settings.latex_dir()
    if tex:
        env["PATH"] = str(tex) + os.pathsep + env["PATH"]
    env["MANIM_KIT"] = json.dumps({"palette": palette, "cache": str(cache / "_formula"), "check": check,
                                   "latex": bool(tex)},
                                  ensure_ascii=False)
    return env


def render_script(code: str, work: Path, w: int, h: int, palette: dict, fps: int = 30,
                  check: bool = True) -> Path:
    """渲染场景脚本，返回 mp4；失败抛 RuntimeError（附错误末尾）。"""
    if _BANNED.search(code):
        raise RuntimeError("脚本包含不允许的语句（import os/subprocess、open()、eval 等）")
    if "class Shot" not in code:
        raise RuntimeError("脚本里没有 class Shot(Scene)")
    script = work / "scene.py"
    script.write_text(code, encoding="utf-8")
    media = work / "media"
    cmd = [sys.executable, "-m", "manim", "render", str(script), "Shot", "-r", f"{w},{h}", "--fps", str(fps),
           "--format", "mp4", "--media_dir", str(media), "-o", "shot", "--disable_caching",
           "--progress_bar", "none", "-v", "WARNING"]
    p = subprocess.run(cmd, cwd=work, env=_env(palette, work.parent, check), capture_output=True, text=True,
                       encoding="utf-8", errors="replace", timeout=int(settings.env("MANIM_TIMEOUT") or 600))
    (work / "render.log").write_text((p.stdout or "") + "\n" + (p.stderr or ""), encoding="utf-8")
    outs = sorted(media.glob("videos/**/shot.mp4"))
    if p.returncode != 0 or not outs:
        tail = _clean_err((p.stdout or "") + "\n" + (p.stderr or ""))
        raise RuntimeError(tail or f"manim 退出码 {p.returncode}")
    return outs[-1]


def _clean_err(text: str) -> str:
    """整理 manim/rich 的报错：还原 \\uXXXX、去掉边框线，优先给出布局检查结果。"""
    text = re.sub(r"\\u([0-9a-fA-F]{4})", lambda m: chr(int(m.group(1), 16)), text)
    lines = [ln.strip(" │╭╮╰╯─┃") for ln in text.splitlines()]
    lines = [ln for ln in lines if ln and not re.fullmatch(r"[─━═│╭╮╰╯┃\s]+", ln)]
    if "LAYOUT_CHECK" in text:
        i = max(i for i, ln in enumerate(lines) if "LAYOUT_CHECK" in ln)
        return "\n".join(lines[i:i + 14])
    return "\n".join(lines[-40:])


def _fit_duration(src: Path, out: Path, duration: float) -> Path:
    """补齐/截断到镜头时长（不足时定格最后一帧）。"""
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(src),
                    "-vf", f"tpad=stop_mode=clone:stop_duration={duration + 1:.2f}", "-t", f"{duration:.3f}",
                    "-r", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "16", "-an", str(out)], check=True)
    return out


def build(spec: dict, duration: float, w: int, h: int, palette: dict, lang: str, log_dir: Path) -> Path:
    from extensions.llm import codex
    goal = (spec.get("goal") or spec.get("concept") or "").strip()
    if not goal:
        raise ValueError("math spec 缺少 goal")
    beats = [str(b) for b in (spec.get("beats") or []) if str(b).strip()]
    formulas = [str(f) for f in (spec.get("formulas") or []) if str(f).strip()]
    key = hashlib.md5(json.dumps([goal, beats, formulas, spec.get("heading", ""), round(duration, 1), w, h,
                                  palette, lang, bool(settings.latex_dir()), CHECK_V], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
    work = CACHE / key
    final = work / "final.mp4"
    if final.exists():
        return final
    work.mkdir(parents=True, exist_ok=True)
    fw = 8.0 * w / h
    prompt = PROMPT.format(goal=goal, beats="\n".join(f"{i + 1}. {b}" for i, b in enumerate(beats)) or "（自行设计 3~5 步）",
                           formulas="；".join(formulas) or "（无）", heading=spec.get("heading", ""),
                           lang_name="中文" if lang.startswith("zh") else "English",
                           w=w, h=h, fw=fw, fh=8.0, dur=duration, kit=KIT_DOC.strip(),
                           formula_rule=RULE_LATEX if settings.latex_dir() else RULE_MATHTEXT)
    res = codex.run_json(prompt, SCHEMA, effort="medium", timeout=900, log_dir=log_dir, tag="manim")
    code = res["code"]
    last_err = ""
    for attempt in range(3):
        (work / f"scene_try{attempt}.py").write_text(code, encoding="utf-8")
        try:
            mp4 = render_script(code, work, w, h, palette)
            return _fit_duration(mp4, final, duration)
        except subprocess.TimeoutExpired:
            last_err = "渲染超时：动画太复杂，请减少物体数量和 always_redraw/updater。"
        except RuntimeError as e:
            last_err = str(e)
        logger.info(f"[math] 第 {attempt + 1} 次渲染失败：{last_err.splitlines()[-1] if last_err else ''}")
        if attempt == 2:
            break
        res = codex.run_json(prompt + "\n\n" + FIX.format(dur=duration, err=last_err[-3000:], code=code), SCHEMA,
                             effort="medium", timeout=900, log_dir=log_dir, tag=f"manim_fix{attempt + 1}")
        code = res["code"]
    if "LAYOUT_CHECK" in last_err:  # 只剩布局小问题：关掉检查出片，交给关键帧质检把关
        try:
            mp4 = render_script(code, work, w, h, palette, check=False)
            logger.warning(f"[math] 仍有布局问题，已忽略检查出片：{last_err.splitlines()[1:3]}")
            (work / "layout_warning.txt").write_text(last_err, encoding="utf-8")
            return _fit_duration(mp4, final, duration)
        except Exception as e:  # noqa: BLE001
            last_err = str(e)
    (work / "FAILED").write_text(last_err[-2000:], encoding="utf-8")
    raise RuntimeError(f"Manim 渲染失败：{last_err[-300:]}")


@register("math")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    ok, why = ready()
    if not ok:
        raise SkipTool(why)
    from extensions.visuals.diagram import frame_clip
    from renderers.hyperframes import hf
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    W, H = ctx.get("size", (1080, 1920))
    lay = hf.panel_layout(spec, style, W, H)
    w, h = lay["body_w"] // 2 * 2, lay["body_h"] // 2 * 2
    p = style.get("palette", {})
    palette = {k: p[k] for k in ("bg", "bg2", "ink", "muted", "accent", "accent2", "card") if k in p}
    palette.setdefault("card", p.get("bg2") or p.get("bg", "#ffffff"))
    clip = build(spec, duration, w, h, palette, ctx.get("lang", "zh"), out_dir / "logs")
    return frame_clip(str(clip), w, h, palette["card"], spec, style, duration, out_dir, ctx, "math")
