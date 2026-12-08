"""machine：用 Anatomy 技能把概念做成一台“真实的小机器”交互图（等距 SVG），Playwright 录下它的自动演示。

很慢（codex 自主构建，通常 10–40 分钟），结果按概念缓存到 storage/ext/_anatomy/<hash>/，同一概念只建一次。
失败 → 降级 diagram（用 spec.diagram 的 SeeCode 图）→ motion。

visual_spec:
  kicker / heading / highlight / note   面板文字
  concept: 要讲清楚的原理（一两句话，越具体越好）
  object: 建议的实物比喻（可选，例如“带弹簧和刻度盘的测试台”）
  example: 直接录制 Anatomy 自带示例（可选：dial-indicator / push-button / desk-computer / ripple-tank ...）
  diagram: 降级用的 SeeCode spec（建议 exploded / isometric / flowchart）
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

from loguru import logger

from extensions import settings
from extensions.visuals.base import SkipTool, register

CACHE = settings.STORAGE / "_anatomy"
PROMPT = """你在一个已经准备好的工作目录里，目录中有 Anatomy 技能（SKILL.md、kit/、references/、scripts/、examples/）。
请严格按 SKILL.md 的方法，做一张 **Figure 级**（40–80 个零件，纯 SVG，不要 WebGL、不要 React、不要 3D）的等距交互图，
用一台真实的小机器来解释下面这个原理：

原理：{concept}
{object_line}
要求：
1. 先读 SKILL.md 和 examples/dial-indicator/build.mjs（最小的完整示例），照它的结构写 `figure/build.mjs`，
   运行 `node figure/build.mjs --light` 生成 `figure/figure-light.html`，再运行 `node figure/build.mjs` 生成 `figure/figure.html`。
   import 路径用 `../kit/...`、`../scripts/...`。
2. 必须有 **idle tour**：没人操作时约 1 秒后自动循环演示原理的关键过程（一个循环 4–8 秒），readout 实时显示真实数值。
3. 卡片上的标题、提示、readout、图例都用{lang_name}，简短。整个图形放在 `.iso-plate` 卡片里。
4. 不要联网，不要安装依赖，不要做 PDF、发布、审计截图；不需要用 Chrome 验证。只要页面能在浏览器里打开并自动动起来。
5. 控制时间：25 分钟内完成。完成后最后一条消息只写生成的 html 文件名。
"""


def _workspace(key: str) -> Path:
    src = settings.anatomy_dir()
    if not src:
        raise SkipTool("未安装 Anatomy（vendor/anatomy 或 .env ANATOMY_DIR）")
    work = CACHE / key
    if (work / "SKILL.md").exists():
        return work
    work.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src / "SKILL.md", work / "SKILL.md")
    for d in ("kit", "references"):
        shutil.copytree(src / d, work / d, dirs_exist_ok=True)
    (work / "scripts").mkdir(exist_ok=True)
    for f in (src / "scripts").glob("*.mjs"):
        if ".test." not in f.name:
            shutil.copy2(f, work / "scripts" / f.name)
    for ex in ("dial-indicator", "push-button"):
        shutil.copytree(src / "examples" / ex, work / "examples" / ex, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("*.pdf"))
    (work / "figure").mkdir(exist_ok=True)
    return work


def build_figure(concept: str, obj: str = "", lang: str = "zh", log_dir: Path | None = None) -> Path:
    """返回 figure html 路径（缓存）。"""
    from extensions.llm import codex
    key = hashlib.md5(json.dumps([concept, obj, lang], ensure_ascii=False).encode()).hexdigest()[:12]
    work = _workspace(key)
    for name in ("figure-light.html", "figure.html"):
        if (work / "figure" / name).exists():
            return work / "figure" / name
    if (work / "FAILED").exists():
        raise RuntimeError(f"该概念之前构建失败：{(work / 'FAILED').read_text(encoding='utf-8')[:200]}")
    prompt = PROMPT.format(concept=concept, object_line=f"建议的实物：{obj}\n" if obj else "",
                           lang_name="中文" if lang.startswith("zh") else "English")
    try:
        codex.run_agent(prompt, work, effort="medium", timeout=int(settings.env("ANATOMY_TIMEOUT") or 2700),
                        log_dir=log_dir or work / "logs", tag="anatomy")
    except Exception as e:
        (work / "FAILED").write_text(str(e)[:1000], encoding="utf-8")
        raise
    # codex 可能没跑 build：补跑一次
    build = work / "figure" / "build.mjs"
    if build.exists() and not any((work / "figure").glob("*.html")):
        for args in (["--light"], []):
            subprocess.run(["node", str(build), *args], cwd=work, capture_output=True, timeout=300)
    for name in ("figure-light.html", "figure.html"):
        if (work / "figure" / name).exists():
            return work / "figure" / name
    htmls = sorted((work / "figure").glob("*.html"))
    if htmls:
        return htmls[0]
    (work / "FAILED").write_text("没有生成 html", encoding="utf-8")
    raise RuntimeError("Anatomy 没有生成 html")


@register("machine")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    from extensions.visuals.diagram import _lum, frame_clip
    from extensions.visuals.recorder import record
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    p = style.get("palette", {})
    light = _lum(p.get("bg", "#fff")) >= 0.4
    if spec.get("example"):
        src = settings.anatomy_dir()
        if not src:
            raise SkipTool("未安装 Anatomy")
        ex = src / "examples" / spec["example"]
        cands = sorted(ex.glob("*-light.html" if light else "*.html"))
        cands = [c for c in cands if "verify" not in c.name and "stress" not in c.name] or sorted(ex.glob("*.html"))
        if not cands:
            raise ValueError(f"Anatomy 示例没有 html：{spec['example']}")
        html = cands[0]
    else:
        concept = (spec.get("concept") or "").strip()
        if not concept:
            raise ValueError("machine spec 缺少 concept")
        html = build_figure(concept, spec.get("object", ""), ctx.get("lang", "zh"), log_dir=out_dir / "logs")
        if light:
            alt = html.with_name(html.name.replace(".html", "-light.html")) if "-light" not in html.name else html
            html = alt if alt.exists() else html
        else:
            alt = html.with_name(html.name.replace("-light.html", ".html"))
            html = alt if alt.exists() else html
    W, H = ctx.get("size", (1080, 1920))
    rec = record(html.resolve().as_uri(), out_dir / "rec.mp4", duration, width=1200, height=900, scale=1.6,
                 select=".iso-svg", theme="light" if light else "dark")
    from extensions.visuals.recorder import autocrop
    rec.update(autocrop(Path(rec["mp4"]), out_dir / "rec_crop.mp4"))
    if rec["errors"]:
        logger.info(f"[machine] 页面报错：{rec['errors'][:3]}")
    paper = "#f6f5f1" if light else "#16171a"
    return frame_clip(rec["mp4"], rec["width"], rec["height"], paper, spec, style, duration, out_dir, ctx, "machine")
