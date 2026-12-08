"""ai_image：AI 生成插图 + 推拉镜头。

后端（.env AI_IMAGE_BACKEND）：
  auto（默认）= ComfyUI 在运行就用 ComfyUI，否则用 Codex 自带生图（image_generation，耗 Codex 额度，约 50 秒一张）
  codex / comfyui = 只用其中一个；off = 关闭（降级 stock → motion）

.env：COMFYUI_URL（默认 http://127.0.0.1:8188）、COMFYUI_CKPT（checkpoint 文件名，留空取第一个）、
      COMFYUI_STEPS（默认 28）、COMFYUI_CFG（默认 6.5）、COMFYUI_WORKFLOW（可选：自定义 API 格式工作流 JSON，
      用 "__PROMPT__" "__NEGATIVE__" "__SEED__" "__WIDTH__" "__HEIGHT__" 作占位符）

visual_spec:
  prompt: 英文画面描述（主体、场景、光线、构图、画风）
  negative: 不想要的（可选）
  kicker / heading / highlight: 叠加文字（可选，heading ≤ 12 字）
  move: in | out | left | right | up | down（推拉方向，默认 in）
  seed: 整数（可选）
"""
from __future__ import annotations

import hashlib
import json
import random
import shutil
import time
from pathlib import Path

import requests
from loguru import logger

from extensions import settings
from extensions.visuals.base import SkipTool, register

NEG = "text, watermark, logo, signature, lowres, blurry, jpeg artifacts, deformed, extra fingers, bad anatomy"
STYLE_HINT = {"science_whiteboard": "clean flat illustration, bright, soft light",
              "tech_launch": "cinematic, dark background, neon rim light, futuristic",
              "news_flash": "photojournalism, realistic, natural light",
              "retro_doc": "vintage film photo, warm tones, film grain",
              "minimal_data": "minimal, clean, white background, editorial",
              "quote_card": "moody cinematic, warm light, shallow depth of field"}


def backend() -> str:
    v = (settings.env("AI_IMAGE_BACKEND") or "auto").strip().lower()
    return v if v in ("auto", "codex", "comfyui", "off") else "auto"


def _which() -> str | None:
    """实际用哪个后端；都不可用返回 None。"""
    b = backend()
    if b == "off":
        return None
    if b in ("auto", "comfyui") and available():
        return "comfyui"
    if b in ("auto", "codex") and codex_ready()[0]:
        return "codex"
    return None


def ready() -> tuple[bool, str]:
    b = backend()
    if b == "off":
        return False, "已在设置里关闭（AI_IMAGE_BACKEND=off）"
    w = _which()
    if w:
        return True, ""
    if b == "comfyui":
        return False, f"ComfyUI 未运行（{base_url()}）"
    return False, codex_ready()[1] if b == "codex" else f"ComfyUI 未运行且 Codex 生图不可用：{codex_ready()[1]}"


_CODEX_OK: tuple[bool, str] | None = None


def codex_ready() -> tuple[bool, str]:
    """Codex 是否开启了 image_generation 功能（codex features list，结果进程内缓存）。"""
    global _CODEX_OK
    if _CODEX_OK is None:
        import subprocess
        try:
            out = subprocess.run([settings.codex_bin(), "features", "list"], capture_output=True, timeout=30).stdout
            line = next((l for l in out.decode("utf-8", "replace").splitlines() if l.split()[:1] == ["image_generation"]), "")
            _CODEX_OK = (True, "") if line.split()[-1:] == ["true"] else (False, "Codex 未开启 image_generation 功能")
        except Exception as e:
            _CODEX_OK = (False, f"Codex 不可用：{str(e)[:80]}")
    return _CODEX_OK


def codex_generate(prompt: str, out_png: Path, portrait: bool, log_dir: Path | None = None, ratio: str = "") -> Path:
    """用 Codex 自带的生图工具画一张图，保存到 out_png。"""
    from PIL import Image
    from extensions.llm import codex
    work = out_png.parent / f"_gen_{out_png.stem}"
    work.mkdir(parents=True, exist_ok=True)
    for f in work.glob("*.png"):
        f.unlink()
    ratio = {"3:4": "竖版 3:4", "1:1": "方形 1:1"}.get(ratio) or ("竖版 9:16" if portrait else "横版 16:9")
    task = (f"用图像生成工具生成一张{ratio}的图片。画面要求：\n{prompt}\n\n"
            "画面里不要出现任何文字、字母、数字、水印或 logo。"
            "生成后把图片保存为当前目录下的 img.png（PNG 格式），不要做其他事情，最后只回复 OK。")
    codex.run_agent(task, work, effort="low", timeout=600, log_dir=log_dir, tag=f"ai_image_{out_png.stem}")
    pngs = sorted(work.glob("*.png"), key=lambda f: f.stat().st_mtime) + sorted(work.glob("*.jp*g"))
    if not pngs:
        raise RuntimeError("Codex 没有生成图片")
    Image.open(pngs[-1]).convert("RGB").save(out_png)
    return out_png


def base_url() -> str:
    return (settings.env("COMFYUI_URL") or "http://127.0.0.1:8188").rstrip("/")


def available() -> bool:
    try:
        return requests.get(base_url() + "/system_stats", timeout=2).ok
    except Exception:
        return False


def _ckpt() -> str:
    name = settings.env("COMFYUI_CKPT")
    if name:
        return name
    info = requests.get(base_url() + "/object_info/CheckpointLoaderSimple", timeout=10).json()
    names = info["CheckpointLoaderSimple"]["input"]["required"]["ckpt_name"][0]
    if not names:
        raise SkipTool("ComfyUI 里没有任何 checkpoint")
    xl = [n for n in names if "xl" in n.lower() or "flux" in n.lower()]
    return (xl or names)[0]


def _workflow(prompt: str, negative: str, seed: int, w: int, h: int) -> dict:
    custom = settings.env("COMFYUI_WORKFLOW")
    if custom and Path(custom).exists():
        txt = Path(custom).read_text(encoding="utf-8")
        for k, v in {"__PROMPT__": prompt, "__NEGATIVE__": negative}.items():
            txt = txt.replace(k, json.dumps(v)[1:-1])
        txt = txt.replace('"__SEED__"', str(seed)).replace('"__WIDTH__"', str(w)).replace('"__HEIGHT__"', str(h))
        return json.loads(txt)
    steps = int(settings.env("COMFYUI_STEPS") or 28)
    cfg = float(settings.env("COMFYUI_CFG") or 6.5)
    return {
        "4": {"class_type": "CheckpointLoaderSimple", "inputs": {"ckpt_name": _ckpt()}},
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": w, "height": h, "batch_size": 1}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": prompt, "clip": ["4", 1]}},
        "7": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["4", 1]}},
        "3": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": steps, "cfg": cfg, "sampler_name": "dpmpp_2m",
                                                   "scheduler": "karras", "denoise": 1.0, "model": ["4", 0],
                                                   "positive": ["6", 0], "negative": ["7", 0], "latent_image": ["5", 0]}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["4", 2]}},
        "9": {"class_type": "SaveImage", "inputs": {"filename_prefix": "mpt_ext", "images": ["8", 0]}},
    }


def generate(prompt: str, negative: str, out_png: Path, w: int, h: int, seed: int, timeout: int = 600) -> Path:
    wf = _workflow(prompt, negative, seed, w, h)
    r = requests.post(base_url() + "/prompt", json={"prompt": wf, "client_id": "mpt-ext"}, timeout=30)
    if not r.ok:
        raise RuntimeError(f"ComfyUI 拒绝任务：{r.text[:300]}")
    pid = r.json()["prompt_id"]
    t0 = time.time()
    while time.time() - t0 < timeout:
        hist = requests.get(f"{base_url()}/history/{pid}", timeout=10).json()
        if pid in hist:
            item = hist[pid]
            if item.get("status", {}).get("status_str") == "error":
                raise RuntimeError(f"ComfyUI 生成失败：{json.dumps(item.get('status'))[:300]}")
            for node in item.get("outputs", {}).values():
                for img in node.get("images", []):
                    data = requests.get(base_url() + "/view", params={"filename": img["filename"],
                                        "subfolder": img.get("subfolder", ""), "type": img.get("type", "output")},
                                        timeout=60).content
                    out_png.write_bytes(data)
                    return out_png
        time.sleep(1.5)
    raise RuntimeError("ComfyUI 生成超时")


def image_png(prompt: str, style: dict, cache_dir: Path, ratio: str = "9:16", negative: str = "",
              seed: int | None = None, log_dir: Path | None = None) -> Path:
    """生成一张图（带缓存），返回 PNG。ratio: 9:16 | 3:4 | 1:1 | 16:9。"""
    which = _which()
    if not which:
        raise SkipTool(ready()[1])
    gw, gh = {"9:16": (832, 1216), "3:4": (896, 1152), "1:1": (1024, 1024), "16:9": (1216, 832)}.get(ratio, (832, 1216))
    hint = style.get("image_hint") or STYLE_HINT.get(style.get("id"), "")
    full = f"{prompt}, {hint}, high quality, detailed".strip(", ")
    neg = negative or NEG
    seed = int(seed or int(hashlib.md5(full.encode()).hexdigest()[:8], 16))
    cache_dir = Path(cache_dir)
    cache_dir.mkdir(parents=True, exist_ok=True)
    key = [full, neg, seed, gw, gh] if which == "comfyui" else ["codex", full, gh > gw] + ([ratio] if ratio not in ("9:16", "16:9") else [])
    png = cache_dir / (hashlib.md5(json.dumps(key).encode()).hexdigest()[:12] + ".png")
    if not png.exists():
        t0 = time.time()
        if which == "comfyui":
            generate(full, neg, png, gw, gh, seed)
        else:
            codex_generate(full + (f"\n避免：{negative}" if negative else ""), png, gh > gw, log_dir=log_dir, ratio=ratio)
        logger.info(f"[ai_image] {which} 生成 {png.name} {time.time() - t0:.0f}s")
    return png


@register("ai_image")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    prompt = (spec.get("prompt") or "").strip()
    if not prompt:
        raise ValueError("ai_image spec 缺少 prompt")
    W, H = ctx.get("size", (1080, 1920))
    png = image_png(prompt, style, settings.STORAGE / (ctx.get("task_id") or "_shared") / "ai_images",
                    "9:16" if H > W else "16:9", spec.get("negative") or "", spec.get("seed"), ctx.get("log_dir"))
    seed = int(spec.get("seed") or int(hashlib.md5(png.stem.encode()).hexdigest()[:8], 16))
    return kenburns(png, spec, style, duration, out_dir, ctx, "ai_image", seed)


def kenburns(png: Path, spec: dict, style: dict, duration: float, out_dir: Path, ctx: dict, name: str,
             seed: int = 0) -> Path:
    """一张图铺满画面 + 推拉镜头 + 可选 kicker/heading（ai_image、source 截图共用）。"""
    from PIL import Image
    from renderers.hyperframes import hf
    W, H = ctx.get("size", (1080, 1920))
    with Image.open(png) as im:
        gw, gh = im.size
    out_dir = Path(out_dir)
    proj = hf._project(out_dir / "proj")
    shutil.copy2(png, proj / "img.png")
    # 铺满画面后留 12% 余量给推拉
    k = max(W / gw, H / gh) * 1.12
    iw, ih = int(gw * k) // 2 * 2, int(gh * k) // 2 * 2
    dx, dy = (iw - W) / 2 * 0.8, (ih - H) / 2 * 0.8
    mv = {"in": (1.0, 1.08, 0, 0, 0, 0), "out": (1.08, 1.0, 0, 0, 0, 0), "left": (1.02, 1.04, dx, 0, -dx, 0),
          "right": (1.02, 1.04, -dx, 0, dx, 0), "up": (1.02, 1.04, 0, dy, 0, -dy), "down": (1.02, 1.04, 0, -dy, 0, dy)}
    s0, s1, x0, y0, x1, y1 = mv.get(spec.get("move") or random.Random(seed).choice(["in", "out", "left", "up"]), mv["in"])
    heading = spec.get("heading") or ""
    page = hf._env.get_template("kenburns.html.j2").render(
        W=W, H=H, D=round(duration, 3), FPS=30, s=hf._D(style), iw=iw, ih=ih, heading=heading,
        kicker=spec.get("kicker") or "", highlight=spec.get("highlight") or [],
        heading_size=96 if len(heading) <= 8 else 76, top_dim=0.45 if heading else 0.15,
        move_json=json.dumps({"s0": s0, "s1": s1, "x0": x0, "y0": y0, "x1": x1, "y1": y1}))
    (proj / "index.html").write_text(page, encoding="utf-8")
    return hf.run_render(proj, out_dir / f"{name}.mp4", quality=ctx.get("quality", "standard"))
