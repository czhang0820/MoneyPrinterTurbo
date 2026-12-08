"""source：直接使用用户上传视频的画面（剪片段 / 截图推近）。只在任务输入是带画面的视频时可用。

visual_spec:
  mode: clip | still（默认 clip）
  start / end: 原视频里的秒数（clip 用；按场景表取）
  t: 截图时间（still 用；默认 start 和 end 的中点）
  layout: full | panel（full = 铺满画面，横屏素材进竖屏时上下用模糊背景补满；panel = 放进风格面板，带 kicker/heading）
  kicker / heading / highlight: 叠加文字（panel 和 still 时显示）
  move: still 的推拉方向（in | out | left | right | up | down）
  speed: 播放速度（可选，0.5–2，默认 1；片段比口播短时自动放慢并定格补足）
"""
from __future__ import annotations

import subprocess
from pathlib import Path

from extensions import settings
from extensions.visuals.base import SkipTool, register

MIN_SPEED = 0.6  # 片段不够长时最多放慢到 0.6 倍，再不够就定格最后一帧


def _src(ctx: dict) -> tuple[str, dict]:
    path = ctx.get("source_video")
    if not path or not Path(path).exists():
        raise SkipTool("这个任务没有上传视频")
    from extensions.source_video import probe
    return path, probe(path)


def _range(spec: dict, info: dict, duration: float) -> tuple[float, float]:
    dur = info["duration"]
    a = max(0.0, min(float(spec.get("start") or 0), max(0.0, dur - 0.5)))
    b = float(spec.get("end") or a + duration)
    b = max(a + 0.4, min(b, dur))
    return a, b


def _fill_filter(W: int, H: int, sw: int, sh: int) -> str:
    """把 [v] 适配到 W×H：比例接近就裁切铺满，否则模糊放大的背景 + 居中完整画面。"""
    if abs((sw / sh) - (W / H)) / (W / H) < 0.18:
        return f"[v]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},setsar=1[out]"
    return (f"[v]split[a][b];[a]scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
            f"boxblur=30:3,eq=brightness=-0.12:saturation=0.8[bg];"
            f"[b]scale={W}:{H}:force_original_aspect_ratio=decrease,setsar=1[fg];"
            f"[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[out]")


def cut(path: str, a: float, b: float, duration: float, out: Path, speed: float = 1.0,
        size: tuple[int, int] | None = None, src_size: tuple[int, int] | None = None) -> Path:
    """剪 [a, b]，按 speed 播放；不够 duration 时放慢（≥ MIN_SPEED）再定格补足；无声。"""
    span = b - a
    speed = max(0.5, min(2.0, float(speed or 1.0)))
    if span / speed < duration:
        speed = max(MIN_SPEED, span / duration)
    play = span / speed
    pad = max(0.0, duration - play + 0.1)
    chain = f"[0:v]trim=0:{span:.3f},setpts=(PTS-STARTPTS)/{speed:.4f},fps=30"
    if pad > 0.05:
        chain += f",tpad=stop_mode=clone:stop_duration={pad:.3f}"
    chain += "[v]"
    fc = chain + (";" + _fill_filter(*size, *src_size) if size else ";[v]null[out]")
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-ss", f"{a:.3f}", "-i", path,
                    "-filter_complex", fc, "-map", "[out]", "-t", f"{duration:.3f}", "-an",
                    "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", str(out)],
                   check=True)
    return out


def still_png(path: str, t: float, out: Path, W: int, H: int, sw: int, sh: int) -> Path:
    """截一帧；比例和画面差很多时做成「模糊背景 + 完整画面」的整图，避免推近时裁掉主体。"""
    from PIL import Image, ImageFilter, ImageEnhance
    from extensions.source_video import frame_at
    raw = frame_at(path, t, out.with_name(out.stem + "_raw.png"))
    if abs((sw / sh) - (W / H)) / (W / H) < 0.18:
        return raw
    im = Image.open(raw).convert("RGB")
    k = max(W / im.width, H / im.height)
    bg = im.resize((int(im.width * k) + 1, int(im.height * k) + 1)).crop((0, 0, W, H))
    bg = ImageEnhance.Brightness(bg.filter(ImageFilter.GaussianBlur(40))).enhance(0.8)
    f = min(W / im.width, H / im.height)
    fg = im.resize((int(im.width * f), int(im.height * f)), Image.LANCZOS)
    bg.paste(fg, ((W - fg.width) // 2, (H - fg.height) // 2))
    bg.save(out)
    return out


@register("source")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    path, info = _src(ctx)
    if not info["has_video"]:
        raise SkipTool("上传的是纯音频，没有画面")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    W, H = ctx.get("size", (1080, 1920))
    sw, sh = info["width"], info["height"]
    a, b = _range(spec or {}, info, duration)
    if (spec or {}).get("mode") == "still":
        from extensions.visuals.ai_image import kenburns
        t = float(spec.get("t") if spec.get("t") is not None else (a + b) / 2)
        png = still_png(path, min(max(0.0, t), info["duration"] - 0.05), out_dir / "still.png", W, H, sw, sh)
        return kenburns(png, spec, style, duration, out_dir, ctx, "source", seed=int(t * 10))
    same_shape = abs((sw / sh) - (W / H)) / (W / H) < 0.18
    if (spec or {}).get("layout") == "panel" and not same_shape:  # 比例相同的素材放进面板只会变小：直接铺满
        clip = cut(path, a, b, duration, out_dir / "clip_raw.mp4", spec.get("speed") or 1.0)
        from extensions.visuals.diagram import frame_clip
        return frame_clip(str(clip), sw, sh, "#000000", spec, style, duration, out_dir, ctx, "source")
    return cut(path, a, b, duration, out_dir / "source.mp4", (spec or {}).get("speed") or 1.0,
               size=(W, H), src_size=(sw, sh))
