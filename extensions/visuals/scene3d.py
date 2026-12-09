"""scene3d：three.js 3D 动画镜头（立体结构、空间关系、天体/分子/机械/地形、绕物体转镜头……）。

导演在分镜里描述“要演示什么”（goal + beats），渲染时由 Codex 写一个 three.js 场景模块（scene.js），
用 renderers/hyperframes/three_kit/kit3d.js 搭场景，HyperFrames 按时间逐帧 seek 渲染（确定性，不靠实时动画）。
渲染前先用无头浏览器预检：脚本报错、标签出界/重叠、物体太小或出画 → 把问题发回 Codex 修（共 3 次）。
结果按 spec/时长/风格/尺寸缓存在 storage/ext/_three/<hash>/。失败 → 降级 math → diagram → motion。

visual_spec:
  kicker / heading / highlight / note   面板文字（标题画在 3D 画面上方）
  goal: 这一镜要让观众看懂什么（1~3 句，具体）
  beats: ["按时间顺序的画面步骤", ...]（3~6 步）
  objects: ["画面里要有的东西", ...]（可空）
"""
from __future__ import annotations

import hashlib
import json
import mimetypes
import re
import shutil
from pathlib import Path

from loguru import logger

from extensions import settings
from extensions.visuals.base import SkipTool, register

CACHE = settings.STORAGE / "_three"
HF = settings.ROOT / "renderers" / "hyperframes"
KIT = HF / "three_kit" / "kit3d.js"
THREE = HF / "node_modules" / "three"
ADDONS = ["geometries/RoundedBoxGeometry.js", "geometries/ParametricGeometry.js",
          "geometries/ConvexGeometry.js", "math/ConvexHull.js"]

SCHEMA = {
    "type": "object",
    "properties": {"code": {"type": "string"}, "plan": {"type": "string"}},
    "required": ["code", "plan"],
    "additionalProperties": False,
}

KIT_DOC = """K 的内容（kit3d.js 已建好渲染器、场景、相机、灯光；你只管搭物体和写 update）：
- K.THREE（完整 three.js r187）、K.scene、K.camera（透视相机 fov 40）、K.W/K.H（画布像素）、K.D（总时长秒）
- K.PAL：风格配色 {bg, bg2, ink, muted, accent, accent2, card}；K.color("accent") 或 K.color("#ff0000") → THREE.Color
- K.lights：{hemi, sun, rim}（已加好，sun 带柔和阴影；可调强度/位置，一般不用动）
- K.mat(color, {rough, metal, opacity, emissive, glow, double, flat}) → MeshStandardMaterial
- K.add(geometry, colorOrMaterial, {at:[x,y,z], parent, shadow}) → Mesh（已加入场景，默认投/收阴影）
- K.box(w,h,d,color,{radius,at}) 圆角方块；K.sphere(r,color,{at})；K.cyl(rTop,rBottom,h,color,{at})
- K.tube([[x,y,z],...], radius, color, {closed}) 粗曲线；K.arrow(from,to,color,{radius}) 箭头，K.setArrow(arrow,from,to) 每帧改
- K.ground({size, y, color, shadowOnly}) 地面圆盘（只想要阴影用 shadowOnly:true）
- K.RoundedBoxGeometry / K.ParametricGeometry / K.ConvexGeometry 可直接 new
- K.label(文字, 目标(Object3D 或 [x,y,z]), {from, to, size, color, offset:[x,y,z], plain}) → 跟随 3D 点的 HTML 标签（中文清晰）；
  from/to 是出现/消失时间（秒，自带淡入淡出）；返回对象的 .opacity 可改；默认是带底色的小牌子，plain:true 为无底色文字
- K.at(t, a, b, ease) → 时间窗 [a,b] 内 0→1 的进度（ease: "inOut" 默认 / "out" / "in" / "linear" / "back"）
- K.lerp(a,b,k)、K.v3(x,y,z)
- K.orbit(度数, {target:[x,y,z], radius, height}) 相机绕目标转（0 度 = 正前方 +z）；K.look([相机位置], [看向])
"""

PROMPT = """你是 three.js 动画师。请写一个 ES module 场景脚本，做竖屏短视频里的一个 3D 演示镜头。

## 这一镜要演示
目标：{goal}
画面步骤（按时间顺序）：
{beats}
画面里要有：{objects}
口播（这一镜同时在说的话）：{narration}
画面上方已经有标题「{heading}」（由别的程序画），3D 画面里**不要再写这个标题**。
语言：{lang_name}（标签文字用这个语言，越少越好，每条 ≤ 8 个字，最多 5 个标签）。

## 画布
- 3D 画布 {w}×{h} 像素（竖长），背景透明（透出风格底色 {bg}），不要设置 scene.background。
- 配色以 K.PAL 为主：主体用 accent / accent2 / ink / muted，大面积用柔和色。
  内容本身就有颜色含义时（太阳黄、海洋蓝、红细胞、绿叶……）必须用对应的真实颜色，并和口播一致。
- 总时长 {dur:.1f} 秒：update(t) 里 t 从 0 走到 {dur:.1f}。前 0.3 秒就要有主体在画面里；
  关键步骤之间留 0.3~0.6 秒停顿；最后至少 0.8 秒画面基本定住，让观众看清结论。

## 必须遵守
1. 写法固定：
   ```js
   export default function build(K) {{
     const {{ THREE }} = K;
     // 建物体、标签（只建一次）
     return (t) => {{
       // 只根据 t 计算每个物体的位置/旋转/缩放/可见性/透明度和相机（纯函数：同一个 t 画面完全一样）
     }};
   }}
   ```
2. 不要 import 任何东西（THREE 从 K 取），不要用 requestAnimationFrame、setTimeout、Date、performance.now、Math.random（要随机就写固定种子的伪随机）、
   fetch、贴图/模型文件、TextGeometry/字体文件；文字一律用 K.label。
3. 主体要大：主体在画面里至少占画布宽度的 55%，放在画布中部；相机运动要慢而稳（整镜转动 ≤ 120 度），不要穿进物体。
   竖屏画布很高：主体要占画布高度的 45% 以上。水平摆放的东西（轨道、地面上的一排物体）要用较高的俯视角（相机高度 ≈ 距离的 0.6~1 倍）
   让它在画面里变“圆”变高，或者把东西上下排布；左右别超出。
4. 标签放在物体外侧（offset 往外推），同一时刻的标签不要互相挨着；标签 size 36~56。
5. 渲染前会自动检查：脚本报错、标签出界/重叠/太小、物体只占画面很小一块、物体出画，都会判失败并让你修改。
6. 好看：用 K.box 圆角体、平滑球体，柔和光影；可以加 K.ground({{shadowOnly:true}}) 让物体有落地阴影；
   出现用缩放/上升/淡入（用 K.at 做缓动），不要突然跳出来。

## kit 说明
{kit}

只输出 JSON：{{"plan": "一句话说明镜头怎么演", "code": "完整 scene.js 代码"}}。
"""

FIX = """上一次的脚本没通过检查。请修正后输出完整的新脚本（同样的 JSON 格式），保持原来的演示内容和总时长 {dur:.1f} 秒。

问题：
```
{err}
```

上一次的脚本：
```js
{code}
```
"""

_BANNED = re.compile(r"\bimport\b|requestAnimationFrame|setTimeout|setInterval|Date\.|performance\.now|Math\.random|"
                     r"\bfetch\(|XMLHttpRequest|\.load\(|localStorage|document\.cookie|\beval\(|new Function")


class LayoutIssues(RuntimeError):
    """预检只剩布局问题（脚本能跑）。"""


def ready() -> tuple[bool, str]:
    if not (THREE / "build" / "three.module.js").exists():
        return False, "未安装 three（renderers/hyperframes 下 npm install three@0.187.0）"
    if not settings.chrome_bin():
        return False, "找不到 chrome-headless-shell"
    return True, ""


def _project(proj: Path, code: str, spec: dict, style: dict, duration: float, W: int, H: int, palette: dict) -> dict:
    from renderers.hyperframes import hf
    hf._project(proj)
    shutil.copy2(KIT, proj / "kit3d.js")
    for f in ("three.module.js", "three.core.js"):
        shutil.copy2(THREE / "build" / f, proj / f)
    for a in ADDONS:
        dst = proj / "addons" / a
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(THREE / "examples" / "jsm" / a, dst)
    (proj / "scene.js").write_text(code, encoding="utf-8")
    lay = hf.panel_layout(spec, style, W, H)
    page = hf._env.get_template("scene3d.html.j2").render(
        W=W, H=H, D=round(duration, 3), FPS=30, s=hf._D(style), spec=hf._D(spec),
        palette_json=json.dumps(palette, ensure_ascii=False), **lay)
    (proj / "index.html").write_text(page, encoding="utf-8")
    return lay


def preflight(proj: Path, duration: float, W: int, H: int, shots: Path | None = None, api: str = "__k3",
              shot_times: list[float] | None = None) -> list[str]:
    """无头浏览器打开项目：脚本报错抛 RuntimeError；返回布局问题列表；shots 给定时保存 3 张预览。"""
    from playwright.sync_api import sync_playwright
    proj = Path(proj)
    errors: list[str] = []

    def route(r):
        path = r.request.url.split("://k3.test/", 1)[-1].split("?")[0]
        f = proj / path
        if not f.is_file():
            return r.fulfill(status=404, body="")
        ctype = "text/javascript" if f.suffix == ".js" else (mimetypes.guess_type(f.name)[0] or "application/octet-stream")
        r.fulfill(status=200, body=f.read_bytes(), headers={"content-type": ctype})

    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=settings.chrome_bin(),
                                    args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"])
        try:
            page = browser.new_context(viewport={"width": W, "height": H}).new_page()
            page.on("pageerror", lambda e: errors.append(f"脚本错误：{e}"[:400]))
            page.on("console", lambda m: m.type == "error" and errors.append(f"console.error：{m.text}"[:300]))
            page.route("http://k3.test/**", route)
            page.goto("http://k3.test/index.html", wait_until="load", timeout=60000)
            try:
                page.wait_for_function(f"() => window.{api}", timeout=20000)
            except Exception:
                errors.append("场景没有启动（build 抛错或模块加载失败）")
            if errors:
                raise RuntimeError("\n".join(dict.fromkeys(errors)))
            # 标题等入场动画结束后再查；抽 6 个时刻
            times = [round(duration * k, 2) for k in (0.12, 0.3, 0.5, 0.7, 0.85, 0.98)]
            page.evaluate("() => window.__panelTl && window.__panelTl.progress(1)")
            issues = page.evaluate(f"() => window.{api}.selfCheck({json.dumps(times)})")
            if shots:
                shots.mkdir(parents=True, exist_ok=True)
                for k, t in enumerate(shot_times or [duration * 0.2, duration * 0.55, duration * 0.95]):
                    page.evaluate(f"() => window.{api}.renderAt({t})")
                    page.screenshot(path=str(shots / f"pre_{k}.png"))
            if errors:
                raise RuntimeError("\n".join(dict.fromkeys(errors)))
            return list(issues)
        finally:
            browser.close()


def _check_code(code: str) -> None:
    body = re.sub(r"//.*|/\*[\s\S]*?\*/", "", code)
    m = _BANNED.search(body)
    if m:
        raise RuntimeError(f"脚本里有不允许的写法：{m.group(0)}（见规则 2）")
    if "export default" not in body:
        raise RuntimeError("脚本必须 export default function build(K)")


def build(spec: dict, duration: float, style: dict, W: int, H: int, palette: dict, lang: str, narration: str,
          log_dir: Path) -> Path:
    from extensions.llm import codex
    from renderers.hyperframes import hf
    goal = (spec.get("goal") or "").strip()
    if not goal:
        raise ValueError("scene3d spec 缺少 goal")
    beats = [str(b) for b in (spec.get("beats") or []) if str(b).strip()]
    objects = [str(o) for o in (spec.get("objects") or []) if str(o).strip()]
    key = hashlib.md5(json.dumps([goal, beats, objects, spec.get("heading", ""), spec.get("kicker", ""),
                                  spec.get("_reserve_bottom", 0), round(duration, 1), W, H, palette, lang,
                                  KIT.stat().st_mtime_ns], ensure_ascii=False, sort_keys=True).encode()).hexdigest()[:12]
    work = CACHE / key
    final = work / "final.mp4"
    if final.exists():
        return final
    work.mkdir(parents=True, exist_ok=True)
    lay = hf.panel_layout(spec, style, W, H)
    prompt = PROMPT.format(goal=goal, beats="\n".join(f"{i + 1}. {b}" for i, b in enumerate(beats)) or "（自行设计 3~5 步）",
                           objects="、".join(objects) or "（按目标自定）", narration=narration or "（无）",
                           heading=spec.get("heading", ""), lang_name="中文" if lang.startswith("zh") else "English",
                           w=lay["body_w"], h=lay["body_h"], bg=palette.get("bg", ""), dur=duration, kit=KIT_DOC.strip())
    res = codex.run_json(prompt, SCHEMA, effort="medium", timeout=900, log_dir=log_dir, tag="three")
    code = res["code"]
    proj = work / "proj"
    last_err, layout_only = "", False
    for attempt in range(3):
        (work / f"scene_try{attempt}.js").write_text(code, encoding="utf-8")
        try:
            _check_code(code)
            _project(proj, code, spec, style, duration, W, H, palette)
            issues = preflight(proj, duration, W, H, shots=work / f"pre{attempt}")
            if not issues:
                return hf.run_render(proj, final)
            last_err, layout_only = "布局检查：\n" + "\n".join(issues[:12]), True
        except RuntimeError as e:
            last_err, layout_only = str(e), False
        logger.info(f"[scene3d] 第 {attempt + 1} 次预检未通过：{last_err.splitlines()[0][:120]}")
        if attempt == 2:
            break
        res = codex.run_json(prompt + "\n\n" + FIX.format(dur=duration, err=last_err[-3000:], code=code), SCHEMA,
                             effort="medium", timeout=900, log_dir=log_dir, tag=f"three_fix{attempt + 1}")
        code = res["code"]
    if layout_only:  # 脚本能跑、只剩布局小问题：照常出片，交给关键帧质检把关
        (work / "layout_warning.txt").write_text(last_err, encoding="utf-8")
        logger.warning(f"[scene3d] 仍有布局问题，照常出片：{last_err.splitlines()[1:3]}")
        return hf.run_render(proj, final)
    (work / "FAILED").write_text(last_err[-2000:], encoding="utf-8")
    raise RuntimeError(f"three.js 场景失败：{last_err[-300:]}")


@register("scene3d")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    ok, why = ready()
    if not ok:
        raise SkipTool(why)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    W, H = ctx.get("size", (1080, 1920))
    p = style.get("palette", {})
    palette = {k: p[k] for k in ("bg", "bg2", "ink", "muted", "accent", "accent2", "card") if k in p}
    palette.setdefault("card", p.get("bg2") or p.get("bg", "#ffffff"))
    clip = build(spec, duration, style, W, H, palette, ctx.get("lang", "zh"), ctx.get("narration", ""),
                 out_dir / "logs")
    out = out_dir / "scene3d.mp4"
    shutil.copy2(clip, out)
    return out
