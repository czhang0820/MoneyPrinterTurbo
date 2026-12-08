"""ai_image（可选）：本地 ComfyUI 生成插图 + 推拉镜头。ComfyUI 没开就跳过，降级 stock → motion。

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


@register("ai_image")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    from renderers.hyperframes import hf
    prompt = (spec.get("prompt") or "").strip()
    if not prompt:
        raise ValueError("ai_image spec 缺少 prompt")
    if not available():
        raise SkipTool(f"ComfyUI 未运行（{base_url()}）")
    W, H = ctx.get("size", (1080, 1920))
    gw, gh = (832, 1216) if H > W else (1216, 832)
    full = f"{prompt}, {STYLE_HINT.get(style.get('id'), '')}, high quality, detailed".strip(", ")
    neg = spec.get("negative") or NEG
    seed = int(spec.get("seed") or int(hashlib.md5(full.encode()).hexdigest()[:8], 16))
    cache = settings.STORAGE / (ctx.get("task_id") or "_shared") / "ai_images"
    cache.mkdir(parents=True, exist_ok=True)
    png = cache / (hashlib.md5(json.dumps([full, neg, seed, gw, gh]).encode()).hexdigest()[:12] + ".png")
    if not png.exists():
        t0 = time.time()
        generate(full, neg, png, gw, gh, seed)
        logger.info(f"[ai_image] 生成 {png.name} {time.time() - t0:.0f}s")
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
    return hf.run_render(proj, out_dir / "ai_image.mp4", quality=ctx.get("quality", "standard"))
