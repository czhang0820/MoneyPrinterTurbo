"""视觉工具箱统一接口。

每个工具实现：render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path(mp4)
统一入口 render_visual 负责：调用工具 → 失败按降级链换工具 → 最后兜底纯色卡，保证整片不失败。
返回 {video, first_frame, tool, requested_tool, fallback_chain, errors}
"""
from __future__ import annotations

import subprocess
import traceback
from pathlib import Path
from typing import Callable

from loguru import logger

from extensions import settings

_TOOLS: dict[str, Callable] = {}

# 降级链：key 失败后依次尝试
FALLBACKS: dict[str, list[str]] = {
    "stock": ["ai_image", "math", "motion"],   # 找不到对题实拍 → AI 生图 → Manim 示意图 → 文字卡
    "ai_image": ["stock", "motion"],
    "chart": ["motion"],
    "diagram": ["motion"],
    "machine": ["diagram", "motion"],
    "math": ["diagram", "motion"],
    "scene3d": ["math", "diagram", "motion"],
    "duo": ["motion"],
    "solo": ["duo", "motion"],
    "webpage": ["motion"],
    "source": ["motion"],
    "code": ["motion"],
    "motion": [],
}


class SkipTool(RuntimeError):
    """工具不可用（如未配置 key），直接降级，不算错误。"""


def register(name: str):
    def deco(fn):
        _TOOLS[name] = fn
        return fn
    return deco


def available_tools() -> list[str]:
    _load_all()
    return sorted(_TOOLS)


def tool_ready(name: str) -> tuple[bool, str]:
    """工具在本机能否真正出效果（给导演选工具用；不能用的工具不提供给大模型）。"""
    from extensions import adapter
    if name == "ai_image":
        from extensions.visuals.ai_image import ready
        return ready()
    if name == "stock":
        return (True, "") if adapter.stock_providers() else (False, "未配置 Pexels/Pixabay key")
    if name == "diagram":
        return (True, "") if settings.seecode_script() else (False, "未安装 SeeCode")
    if name == "machine":
        return (True, "") if settings.anatomy_dir() else (False, "未安装 Anatomy")
    if name == "math":
        from extensions.visuals.manim_anim import ready
        return ready()
    if name == "scene3d":
        from extensions.visuals.scene3d import ready
        return ready()
    return True, ""


def _load_all():
    from extensions.visuals import ai_image, chart, code, diagram, duo, machine, manim_anim, motion, scene3d, source, stock, webpage  # noqa: F401  注册副作用


def _fallback_spec(seg: dict) -> dict:
    """降级到 motion 时，用镜头文案生成一张卡片。"""
    spec = dict(seg.get("visual_spec") or {})
    fb = spec.get("fallback") or {}
    return {
        "layout": fb.get("layout") or ("quote" if len(seg.get("on_screen_text") or "") > 4 else "card"),
        "heading": fb.get("heading") or seg.get("on_screen_text") or seg.get("narration", "")[:18],
        "body": fb.get("body") or "",
        "kicker": fb.get("kicker") or spec.get("kicker") or "",
        "highlight": fb.get("highlight") or spec.get("highlight") or [],
    }


def _illustrate_spec(seg: dict) -> dict:
    """stock 找不到对题素材时，改用 math 画一张示意图（简单图形还原 must_show 的场景）。"""
    spec = dict(seg.get("visual_spec") or {})
    fb = spec.get("fallback") or {}
    must = spec.get("must_show") or spec.get("query") or ""
    narration = seg.get("narration", "")
    return {
        "kicker": fb.get("kicker") or spec.get("kicker") or "",
        "heading": fb.get("heading") or seg.get("on_screen_text") or narration[:14],
        "highlight": fb.get("highlight") or spec.get("highlight") or [],
        "goal": (f"这一镜原本要放实拍画面（{must}），但找不到对题的素材，改画一张干净的示意图来代替："
                 f"用线条、弧、圆、色块等简单图形把这个场景画出来，让观众一眼看懂口播在说什么。"
                 f"口播：“{narration}”。不要写公式，不要画坐标轴网格，文字标注 ≤ 3 处。"),
        "beats": [f"先画出场景的基本元素（{must}）", "再逐步画出口播强调的关键部分，并用颜色突出",
                  "最后定格，给关键部分加一个简短标注"],
        "formulas": [],
    }


def _image_spec(seg: dict) -> dict:
    """stock 找不到对题素材时，改用 AI 生图（写实风格画出 must_show 的场景）。"""
    spec = dict(seg.get("visual_spec") or {})
    fb = spec.get("fallback") or {}
    must = spec.get("must_show") or spec.get("query") or ""
    return {"prompt": f"photorealistic documentary photo: {must}. Scene that matches this narration: {seg.get('narration', '')}",
            "kicker": fb.get("kicker") or spec.get("kicker") or "", "heading": spec.get("heading") or "",
            "highlight": spec.get("highlight") or [], "move": spec.get("move") or "in"}


def _solid_card(text: str, duration: float, style: dict, out: Path) -> Path:
    bg = style.get("palette", {}).get("bg", "#111111").lstrip("#")
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi",
                    "-i", f"color=c=0x{bg}:s=1080x1920:r=30:d={duration}",
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", str(out)], check=True)
    return out


def render_visual(seg: dict, duration: float, style: dict, out_dir: Path, ctx: dict | None = None) -> dict:
    _load_all()
    ctx = ctx or {}
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    requested = seg.get("visual_tool") or "motion"
    chain = [requested] + [t for t in FALLBACKS.get(requested, ["motion"]) if t != requested]
    if "motion" not in chain:
        chain.append("motion")
    errors = []
    for tool in chain:
        fn = _TOOLS.get(tool)
        if fn is None:
            errors.append(f"{tool}: 未实现")
            continue
        spec = seg.get("visual_spec") or {}
        if tool != requested and tool == "motion":
            spec = _fallback_spec(seg)
        elif tool != requested and requested == "stock" and tool == "ai_image":
            ok, why = tool_ready("ai_image")
            if not ok:
                errors.append(f"ai_image: 跳过（{why}）")
                continue
            spec = _image_spec(seg)
        elif tool != requested and requested == "stock" and tool == "math":
            ok, why = tool_ready("math")
            if not ok:
                errors.append(f"math: 跳过（{why}）")
                continue
            spec = _illustrate_spec(seg)
        try:
            video = fn(spec, duration, style, out_dir / tool, ctx)
            ff = out_dir / f"{tool}_first.png"
            from renderers.hyperframes.hf import first_frame
            first_frame(video, ff, at=min(duration * 0.6, max(0.1, duration - 0.2)))
            return {"video": str(video), "first_frame": str(ff), "tool": tool, "requested_tool": requested,
                    "fallback_chain": chain[: chain.index(tool) + 1], "errors": errors}
        except SkipTool as e:
            errors.append(f"{tool}: 跳过（{e}）")
            logger.info(f"[visual] {seg.get('id')} {tool} 跳过：{e}")
        except Exception as e:
            errors.append(f"{tool}: {e}")
            logger.warning(f"[visual] {seg.get('id')} {tool} 失败：{e}\n{traceback.format_exc()[-800:]}")
    out = _solid_card(seg.get("on_screen_text", ""), duration, style, out_dir / "solid.mp4")
    ff = out_dir / "solid_first.png"
    from renderers.hyperframes.hf import first_frame
    first_frame(out, ff, at=0.1)
    return {"video": str(out), "first_frame": str(ff), "tool": "solid", "requested_tool": requested,
            "fallback_chain": chain + ["solid"], "errors": errors}
