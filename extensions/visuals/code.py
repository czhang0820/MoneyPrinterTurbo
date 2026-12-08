"""code：代码高亮逐行动画（Pygments 着色 + HyperFrames/GSAP 逐行出现、重点行高亮）。

visual_spec:
  kicker / heading / highlight   顶部文字
  code: 代码文本（建议 ≤ 16 行，每行 ≤ 40 字符）
  language: python | javascript | bash | sql | ...（可省略，自动识别）
  filename: 窗口标题（可选）
  focus_lines: [重点行号，从 1 开始]
  output: 运行结果（可选，显示在代码下方）
"""
from __future__ import annotations

import html
from pathlib import Path

from pygments import lex
from pygments.lexers import get_lexer_by_name, guess_lexer
from pygments.token import Token

from extensions.visuals.base import register
from extensions.visuals.diagram import _lum
from renderers.hyperframes import hf

MAX_LINES = 18


def _css_class(tt) -> str:
    for base, cls in ((Token.Comment, "c"), (Token.Keyword, "k"), (Token.Name.Function, "f"),
                      (Token.Name.Class, "f"), (Token.Name.Builtin, "b"), (Token.Name.Decorator, "b"),
                      (Token.Literal.String, "s"), (Token.Literal.Number, "n"), (Token.Operator, "o"),
                      (Token.Punctuation, "p")):
        if tt in base:
            return cls
    return ""


def highlight_lines(code: str, language: str = "") -> list[str]:
    try:
        lexer = get_lexer_by_name(language) if language else guess_lexer(code)
    except Exception:
        lexer = get_lexer_by_name("text")
    lines, cur = [], []
    for tt, val in lex(code, lexer):
        parts = val.split("\n")
        for j, part in enumerate(parts):
            if j:
                lines.append("".join(cur))
                cur = []
            if part:
                cls = _css_class(tt)
                esc = html.escape(part)
                cur.append(f'<span class="t{cls}">{esc}</span>' if cls else esc)
    if cur:
        lines.append("".join(cur))
    while lines and not lines[-1].strip():
        lines.pop()
    return lines


@register("code")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    code = (spec.get("code") or "").replace("\t", "    ").rstrip()
    if not code.strip():
        raise ValueError("code spec 缺少 code")
    raw = code.split("\n")
    start_no = 1
    focus = [int(x) for x in (spec.get("focus_lines") or []) if str(x).isdigit()]
    if len(raw) > MAX_LINES:  # 太长：截取重点行附近
        c = (focus[0] - 1) if focus else 0
        s0 = max(0, min(c - 3, len(raw) - MAX_LINES))
        code = "\n".join(raw[s0:s0 + MAX_LINES])
        start_no = s0 + 1
    lines = highlight_lines(code, (spec.get("language") or "").lower())
    hl = [n - start_no for n in focus if 0 <= n - start_no < len(lines)]
    W, H = ctx.get("size", (1080, 1920))
    lay = hf.panel_layout(spec, style, W, H)
    longest = max((len(l) for l in code.split("\n")), default=10)
    gutter = 80
    font = int(min(40, (lay["body_w"] - gutter - 50) / max(20, longest) / 0.6, lay["body_h"] * 0.8 / max(6, len(lines)) / 1.5))
    font = max(22, font)
    p = style.get("palette", {})
    dark_style = _lum(p.get("bg", "#000")) < 0.4
    editor_bg = "#0f1117" if not dark_style else "rgba(0,0,0,.55)"
    ink, muted = "#e6e9f2", "#8a93a8"
    acc, acc2 = p.get("accent", "#ff7b72"), p.get("accent2", "#79c0ff")
    token_css = (f".tk{{color:{acc}}} .ts{{color:#a5d6a7}} .tn{{color:{acc2}}} .tc{{color:{muted};font-style:italic}}"
                 f" .tf{{color:#82aaff}} .tb{{color:#ffcb6b}} .to{{color:#c3cee3}} .tp{{color:#c3cee3}}")
    code_h = 64 + 56 + int(len(lines) * font * 1.5)
    output = (spec.get("output") or "").strip()
    out_dir = Path(out_dir)
    return hf.render_panel(
        "code.html.j2", spec, style, duration, out_dir / "proj", out_dir / "code.mp4", W=W, H=H,
        quality=ctx.get("quality", "standard"), lines=lines, start_no=start_no, hl_json=str(hl),
        filename=spec.get("filename") or {"python": "main.py", "javascript": "app.js", "bash": "terminal"}.get(
            (spec.get("language") or "").lower(), "code"),
        font_size=font, gutter=gutter, editor_bg=editor_bg, editor_ink=ink, editor_muted=muted,
        out_color=acc2 if dark_style else "#a5d6a7", output=html.escape(output[:300]),
        out_top=min(code_h + 30, lay["body_h"] - 140), token_css=token_css)
