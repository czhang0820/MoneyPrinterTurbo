"""Manim 场景脚本的公共工具：`from extensions.visuals.manim_kit import *`

- 本机没有 LaTeX 时：MathTex / Tex 被替换为 matplotlib mathtext 排版（SVG 路径），
  支持常用写法：分式 \\frac、根号 \\sqrt、上下标、希腊字母、\\sum \\int \\cdot \\times \\le \\approx 等。
  多段写法 MathTex("a^2", "+", "b^2") 依然可按下标取各段（用于变色、TransformMatchingTex 等）。
- 中文一律用 Txt(...)（微软雅黑），公式里不要写中文。
- PAL：当前风格配色；W_UNITS / H_UNITS：画面宽高（Manim 单位）。
"""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path

from manim import *  # noqa: F401,F403
from manim import VGroup, VMobject, SVGMobject, Text, config, RIGHT, ORIGIN, WHITE

_CFG = json.loads(os.environ.get("MANIM_KIT", "{}") or "{}")
class _Pal(dict):
    """配色表，键不区分大小写（PAL["ink"] 与 PAL["INK"] 等价）。"""

    def __getitem__(self, k):
        return super().__getitem__(str(k).lower())

    def get(self, k, d=None):
        return super().get(str(k).lower(), d)

    def __contains__(self, k):
        return super().__contains__(str(k).lower())


PAL: dict = _Pal({k.lower(): v for k, v in {"bg": "#ffffff", "ink": "#1d2433", "muted": "#5b6478",
                                            "accent": "#2f6bff", "accent2": "#ff8a00", "card": "#ffffff",
                                            **(_CFG.get("palette") or {})}.items()})
FONT: str = _CFG.get("font") or "Microsoft YaHei"
INK, MUTED, ACCENT, ACCENT2 = PAL["ink"], PAL["muted"], PAL["accent"], PAL["accent2"]
W_UNITS: float = config.frame_width
H_UNITS: float = config.frame_height
_CACHE = Path(_CFG.get("cache") or Path.cwd() / "_formula")
_PT = 0.0128  # 每 pt 的 Manim 单位（font_size=48 时字高接近 Manim 自带 MathTex）


def _svg(tex: str, size: float = 48) -> Path:
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    matplotlib.rcParams["svg.fonttype"] = "path"
    matplotlib.rcParams["mathtext.fontset"] = "stix"
    _CACHE.mkdir(parents=True, exist_ok=True)
    key = hashlib.md5(f"stix|{tex}|{size}".encode()).hexdigest()[:16]
    out = _CACHE / f"{key}.svg"
    if not out.exists():
        s = tex.strip()
        if not (s.startswith("$") and s.endswith("$")):
            s = f"${s}$"
        fig = plt.figure(figsize=(0.01, 0.01))
        fig.text(0, 0, s, fontsize=size, color="black")
        fig.patch.set_visible(False)
        fig.savefig(out, format="svg", transparent=True, bbox_inches="tight", pad_inches=0.02)
        plt.close(fig)
        import re
        svg = out.read_text(encoding="utf-8")
        # 去掉画布背景矩形（fill:none，导入 Manim 后会被填成实心块）
        svg = re.sub(r'<g id="patch_\d+">.*?</g>', "", svg, flags=re.S)
        out.write_text(svg, encoding="utf-8")
    return out


def _svg_height_pt(tex: str) -> float:
    import re
    head = _svg(tex).read_text(encoding="utf-8")[:2000]
    m = re.search(r'height="([\d.]+)pt"', head)
    return float(m.group(1)) if m else 0.0


def _glyphs(tex: str) -> VGroup:
    m = SVGMobject(str(_svg(tex)), stroke_width=0, fill_opacity=1)
    return VGroup(*m.family_members_with_points())


class _MplMathTex(VGroup):
    """无 LaTeX 版 MathTex：接口与 Manim 的基本一致（多段字符串、font_size、color、substrings_to_isolate 忽略）。"""

    def __init__(self, *parts: str, font_size: float = 48, color=None, tex_to_color_map: dict | None = None,
                 **kwargs):
        kwargs.pop("substrings_to_isolate", None)
        kwargs.pop("tex_template", None)
        kwargs.pop("arg_separator", None)
        parts = [str(p) for p in parts if str(p) != ""] or [" "]
        self.tex_strings = parts
        whole = _glyphs(" ".join(parts) if len(parts) > 1 else parts[0])
        groups: list[VGroup] = []
        if len(parts) > 1:
            counts = [len(_glyphs(p)) if p.strip() else 0 for p in parts]
            if sum(counts) == len(whole):
                i = 0
                for c in counts:
                    groups.append(VGroup(*whole[i:i + c]))
                    i += c
        if not groups:
            groups = [whole] + [VGroup() for _ in parts[1:]]
        super().__init__(*groups, **kwargs)
        pt_h = _svg_height_pt(" ".join(parts) if len(parts) > 1 else parts[0])
        if self.height > 0 and pt_h > 0:
            # matplotlib 以 48pt 排版：按 font_size 换算成 Manim 单位
            self.scale_to_fit_height(pt_h * _PT * font_size / 48)
        self.set_color(color or INK)
        for sub, col in (tex_to_color_map or {}).items():
            self.set_color_by_tex(sub, col)
        self.move_to(ORIGIN)

    def get_part_by_tex(self, tex: str):
        for s, g in zip(self.tex_strings, self.submobjects):
            if tex in s:
                return g
        return None

    def set_color_by_tex(self, tex: str, color, **kw):
        for s, g in zip(self.tex_strings, self.submobjects):
            if tex in s:
                g.set_color(color)
        return self


if _CFG.get("latex"):  # 有 LaTeX：用 Manim 原生实现
    from manim import MathTex, Tex  # noqa: E402,F811
else:
    MathTex = _MplMathTex
    Tex = _MplMathTex

# Manim 默认白色（为黑底设计）：统一改成风格墨色，浅色卡片上才看得见
import manim as _mm  # noqa: E402

for _cls in (_mm.VMobject, _mm.MathTex, _mm.Tex, _mm.SingleStringMathTex, _mm.Text, _mm.MarkupText,
             _mm.Paragraph, _mm.DecimalNumber, _mm.Integer):
    try:
        _cls.set_default(color=INK)
    except Exception:  # noqa: BLE001
        pass


# ---------- 容错：Codex 脚本里常见的两种类型小错，直接兼容，不再白白失败一轮 ----------
import numpy as _np  # noqa: E402

# 1) 路径点写成 Python 列表（add_line_to([1, 2, 0])）：Manim 要 numpy 数组，否则 TypeError
def _arr_points(fn):
    def wrap(self, *pts, **kw):
        return fn(self, *[_np.asarray(p, dtype=float) if isinstance(p, (list, tuple)) else p for p in pts], **kw)
    wrap.__wrapped__ = fn
    return wrap


for _name in ("add_line_to", "add_cubic_bezier_curve_to", "add_quadratic_bezier_curve_to", "start_new_path",
              "add_smooth_curve_to"):
    if hasattr(_mm.VMobject, _name) and not hasattr(getattr(_mm.VMobject, _name), "__wrapped__"):
        setattr(_mm.VMobject, _name, _arr_points(getattr(_mm.VMobject, _name)))

# 2) interpolate_color 传了十六进制字符串（PAL 里的颜色都是字符串）：先转成 ManimColor
_orig_interp_color = _mm.interpolate_color


def interpolate_color(color1, color2, alpha):  # noqa: F811
    return _orig_interp_color(_mm.ManimColor(color1), _mm.ManimColor(color2), alpha)


_mm.interpolate_color = interpolate_color


def Txt(text: str, size: float = 40, color=None, weight: str = "NORMAL", **kw) -> Text:
    """中文/普通文字（微软雅黑）。size 是 Manim font_size。"""
    return Text(text, font=FONT, font_size=size, color=color or INK, weight=weight, **kw)


def fit(mob, max_w: float | None = None, max_h: float | None = None):
    """等比缩小到不超出给定宽高（默认留 8% 边距）。"""
    max_w = max_w or W_UNITS * 0.92
    max_h = max_h or H_UNITS * 0.92
    if mob.width > max_w:
        mob.scale_to_fit_width(max_w)
    if mob.height > max_h:
        mob.scale_to_fit_height(max_h)
    return mob


# ---------- 画面检查：文字互相重叠 / 超出画面 → 渲染失败（错误发回 Codex 修） ----------
import manim as _m  # noqa: E402


def _texts(scene) -> list:
    """画面上所有最外层文字对象（Text / MathTex；MathTex 的子段不重复计）。"""
    out = []
    for top in scene.mobjects:
        for m in top.get_family():
            if isinstance(m, (Text, _MplMathTex, _m.MathTex, _m.Tex)) and m.family_members_with_points():
                out.append(m)
    return [m for m in out if not any(m is not o and m in o.get_family() for o in out)]


def _box(m):
    pts = m.get_all_points()
    if len(pts) == 0:
        return None
    return (pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max())


def _visible(m) -> bool:
    try:
        return max((max(x.get_fill_opacity(), x.get_stroke_opacity() if x.get_stroke_width() > 0 else 0)
                    for x in m.family_members_with_points()), default=0) > 0.15
    except Exception:
        return True


class Scene(_m.Scene):
    """带布局检查的 Scene：每次 play/wait 结束时检查文字是否重叠、物体是否出界。"""

    def _layout_check(self, when: str):
        hw, hh = config.frame_width / 2, config.frame_height / 2
        issues = getattr(self, "_layout_issues", [])
        import numpy as np
        for top in self.mobjects:
            pts = [x.points for x in top.family_members_with_points()]
            if not pts:
                continue
            allp = np.concatenate(pts)
            b = (allp[:, 0].min(), allp[:, 1].min(), allp[:, 0].max(), allp[:, 1].max())
            if _visible(top) and (b[0] < -hw - 0.05 or b[2] > hw + 0.05 or b[1] < -hh - 0.05 or b[3] > hh + 0.05):
                issues.append(f"{when}: {type(top).__name__} 超出画面（x {b[0]:.2f}~{b[2]:.2f}，y {b[1]:.2f}~{b[3]:.2f}；"
                              f"画面 x ±{hw:.2f}，y ±{hh:.2f}）")
        # 记录当前所有可见物体的总范围（结束时检查主体是不是缩成一小团）
        ext = [b for b in (_box(top) for top in self.mobjects if _visible(top)) if b]
        if ext:
            self._extent = (min(b[0] for b in ext), min(b[1] for b in ext), max(b[2] for b in ext), max(b[3] for b in ext))
        ts = [t for t in _texts(self) if _visible(t)]

        def name(t):
            return getattr(t, "text", None) or "".join(getattr(t, "tex_strings", []))[:20]

        px = config.pixel_height / config.frame_height  # 每单位多少像素
        for t in ts:
            b = _box(t)
            if b and (b[3] - b[1]) * px < 22 and (b[2] - b[0]) * px < 600:
                issues.append(f"{when}: 文字太小「{name(t)}」（高约 {(b[3] - b[1]) * px:.0f} 像素，至少 28 像素）")
        gap = 10 / px  # 文字之间至少留 10 像素
        for i in range(len(ts)):
            for j in range(i + 1, len(ts)):
                a, c = _box(ts[i]), _box(ts[j])
                if not a or not c:
                    continue
                ix = min(a[2], c[2]) - max(a[0], c[0])
                iy = min(a[3], c[3]) - max(a[1], c[1])
                if ix > 0 and iy > 0:
                    small = min((a[2] - a[0]) * (a[3] - a[1]), (c[2] - c[0]) * (c[3] - c[1])) or 1e-6
                    if ix * iy / small > 0.04:
                        issues.append(f"{when}: 文字重叠「{name(ts[i])}」与「{name(ts[j])}」")
                        continue
                # 上下排（水平方向重合过半）但垂直间距不足：两行字贴在一起
                w = min(a[2] - a[0], c[2] - c[0])
                if ix > 0.5 * w and -gap < iy:
                    issues.append(f"{when}: 文字上下贴在一起「{name(ts[i])}」与「{name(ts[j])}」（行距 < 10 像素，"
                                  f"把下面一行往下移或缩小字号）")
                    continue
                # 同一行（垂直方向重合过半）但水平间距不足：看起来连成一串
                h = min(a[3] - a[1], c[3] - c[1])
                if iy > 0.5 * h and -gap < ix <= 0:
                    issues.append(f"{when}: 文字挤在一起「{name(ts[i])}」与「{name(ts[j])}」（间距 < 10 像素，"
                                  f"需拉开或改成一个文字对象）")
        self._layout_issues = issues

    def play(self, *args, **kwargs):
        super().play(*args, **kwargs)
        self._layout_check(f"第 {self.renderer.num_plays} 个动画后（约 {self.renderer.time:.1f} 秒）")

    def tear_down(self):
        super().tear_down()
        seen, issues = set(), []
        for it in getattr(self, "_layout_issues", []):
            what = it.split(": ", 1)[-1]
            if what not in seen:  # 同一个问题只报第一次出现的时刻
                seen.add(what)
                issues.append(it)
        e = getattr(self, "_extent", None)
        if e:
            fw, fh = config.frame_width, config.frame_height
            rw, rh = (e[2] - e[0]) / fw, (e[3] - e[1]) / fh
            if rw < 0.6 and rh < 0.6:
                issues.append(f"结尾画面：主体太小（所有内容只占画面宽 {rw:.0%}、高 {rh:.0%}），"
                              "请整体放大，主体占画面宽度六成以上")
        if issues and _CFG.get("check", True):
            raise RuntimeError("LAYOUT_CHECK 画面布局问题：\n" + "\n".join(issues[:12]))
