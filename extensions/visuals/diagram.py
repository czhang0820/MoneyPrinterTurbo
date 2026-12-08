"""diagram：SeeCode 根据 JSON 生成动画图解，CLI 直接导出 MP4，再放进风格面板（标题 + 圆角卡片）。

visual_spec:
  kicker / heading / highlight / note   面板上的文字（heading 建议 ≤14 字）
  diagram: SeeCode spec（type 必填，如 flowchart / process / loop / sequence / timeline / tree / layers /
           exploded / isometric / venn / pyramid / bar / line ...，字段见 prompts/tools/diagram.md）
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
from pathlib import Path

from loguru import logger

from extensions import settings
from extensions.visuals.base import SkipTool, register

SC_HOME = settings.STORAGE / "_seecode"


def _lum(hex_color: str) -> float:
    h = hex_color.lstrip("#")
    if len(h) != 6:
        return 0.5
    r, g, b = (int(h[i:i + 2], 16) / 255 for i in (0, 2, 4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def theme_for(style: dict) -> tuple[str, dict]:
    """风格调色板 → SeeCode 品牌 profile；返回 (light|dark, 颜色)。"""
    p = style.get("palette", {})
    bg = p.get("bg", "#ffffff")
    dark = _lum(bg) < 0.4
    paper = p.get("bg2") if dark else (p.get("card") if str(p.get("card", "")).startswith("#") else p.get("bg2"))
    colors = {"paper": paper or bg, "ink": p.get("ink", "#111111"), "accent": p.get("accent", "#ff3b30"),
              "link": p.get("accent2", "#2f6bff"), "muted": p.get("muted", "#6b6b6b")}
    return ("dark" if dark else "light"), colors


def _sc(args: list[str], cwd: Path, timeout: int = 300) -> dict:
    script = settings.seecode_script()
    if not script:
        raise SkipTool("未安装 SeeCode（vendor/seecode 或 .env SEECODE_DIR）")
    env = {**os.environ, "SEECODE_HOME": str(SC_HOME)}
    r = subprocess.run(["node", str(script), *args], cwd=cwd, capture_output=True, text=True, encoding="utf-8",
                       errors="replace", timeout=timeout, env=env)
    line = (r.stdout.strip().splitlines() or ["{}"])[-1]
    try:
        res = json.loads(line)
    except json.JSONDecodeError:
        res = {"ok": False, "raw": (r.stdout + r.stderr)[-800:]}
    if not res.get("ok"):
        raise RuntimeError(f"SeeCode {args[0]} 失败：{json.dumps(res, ensure_ascii=False)[:800]}")
    return res


def export_diagram(dspec: dict, style: dict, duration: float, work: Path, lang: str = "zh") -> dict:
    """SeeCode spec → mp4 + png，返回 {mp4, png, width, height, problems, paper}."""
    work.mkdir(parents=True, exist_ok=True)
    theme, colors = theme_for(style)
    prof = SC_HOME / "profiles" / f"{style.get('id', 'default')}.json"
    prof.parent.mkdir(parents=True, exist_ok=True)
    prof.write_text(json.dumps({"brand": colors, "dark": colors}, ensure_ascii=False), encoding="utf-8")
    (work / ".seecode").mkdir(exist_ok=True)
    (work / ".seecode" / "config.json").write_text(json.dumps(
        {"profile": style.get("id", "default"), "watermark": False, "fonts": "system"}), encoding="utf-8")
    d = dict(dspec)
    d.setdefault("lang", "zh-CN" if lang.startswith("zh") else "en")
    d.setdefault("size", "square")
    d["title"] = ""          # 标题由面板显示
    d["eyebrow"] = ""
    d.pop("subtitle", None)
    d["watermark"] = False
    d["skin"] = theme
    (work / "d.json").write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    res = _sc(["render", "d.json", "--out", "d.html"], work)
    problems = [p for p in res.get("problems", []) if str(p.get("code", "")).startswith("W_")]
    exp = _sc(["export", "d.html", "--formats", "mp4,png", "--duration", f"{max(2.0, duration):.2f}",
               "--theme", theme, "--crop", "diagram", "--fps", "30", "--scale", "3"], work, timeout=600)
    files = {f["format"]: f for f in exp["files"]}
    return {"mp4": files["mp4"]["path"], "png": files["png"]["path"], "width": files["mp4"]["width"],
            "height": files["mp4"]["height"], "problems": problems, "paper": colors["paper"]}


def frame_clip(clip_mp4: str, cw: int, ch: int, paper: str, spec: dict, style: dict, duration: float,
               out_dir: Path, ctx: dict, name: str) -> Path:
    """把外部视频放进面板：按内容区大小等比适配。"""
    from renderers.hyperframes import hf
    W, H = ctx.get("size", (1080, 1920))
    lay = hf.panel_layout(spec, style, W, H)
    bw, bh = lay["body_w"], lay["body_h"]
    if cw / ch > 1.15 and H > W:  # 横向内容：放宽到接近屏幕边缘，别浪费竖屏宽度
        bw = W - 36
    k = min(bw / cw, bh / ch)
    fw, fh = int(cw * k) // 2 * 2, int(ch * k) // 2 * 2
    return hf.render_panel("clip.html.j2", spec, style, duration, out_dir / "proj", out_dir / f"{name}.mp4",
                           W=W, H=H, quality=ctx.get("quality", "standard"), files={"clip.mp4": clip_mp4},
                           fw=fw, fh=fh, frame_bg=paper)


def _lbl(x) -> tuple[str, str, bool]:
    if isinstance(x, dict):
        return str(x.get("label", "")), str(x.get("sub", "") or ""), bool(x.get("focal"))
    return str(x), "", False


def to_vertical(d: dict) -> dict:
    """竖屏：把天生横向的 process / layers 改成自上而下的 flowchart，避免画面变成一条细长条。"""
    t = d.get("type")
    rows = []
    if t == "process":
        rows = [_lbl(x) for x in d.get("steps", [])]
    elif t == "layers":
        for L in d.get("layers", []):
            label, sub, focal = _lbl(L)
            items = "、".join(str(i) for i in (L.get("items") or [])[:3]) if isinstance(L, dict) else ""
            rows.append((label, sub or items, focal))
    else:
        return d
    if not rows:
        return d
    nodes, edges = [], []
    for i, (label, sub, focal) in enumerate(rows):
        n = {"id": f"n{i}", "label": label, "row": i, "col": 0}
        if sub:
            n["sub"] = sub
        if focal:
            n["focal"] = True
        if i in (0, len(rows) - 1):
            n["shape"] = "terminal"
        nodes.append(n)
        if i:
            edges.append([f"n{i - 1}", f"n{i}", "", "primary"])
    out = {k: v for k, v in d.items() if k not in ("steps", "layers", "numbered", "type")}
    return {**out, "type": "flowchart", "dir": "TB", "nodes": nodes, "edges": edges}


@register("diagram")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    dspec = spec.get("diagram") or {k: v for k, v in spec.items() if k not in ("kicker", "heading", "highlight", "note", "fallback")}
    if not dspec.get("type"):
        raise ValueError("diagram spec 缺少 diagram.type")
    out_dir = Path(out_dir)
    W, H = ctx.get("size", (1080, 1920))
    if H > W:
        dspec = to_vertical(dspec)
    key = hashlib.md5(json.dumps([dspec, style.get("id"), round(duration, 2)], ensure_ascii=False,
                                 sort_keys=True).encode()).hexdigest()[:10]
    work = out_dir / f"seecode_{key}"
    res = export_diagram(dspec, style, duration, work, ctx.get("lang", "zh"))
    if res["problems"]:
        logger.info(f"[diagram] SeeCode 提示：{[p.get('code') for p in res['problems']]}")
    from extensions.visuals.recorder import autocrop
    cr = autocrop(Path(res["mp4"]), work / "cropped.mp4")
    return frame_clip(cr["mp4"], cr["width"], cr["height"], res["paper"], spec, style, duration, out_dir, ctx,
                      "diagram")
