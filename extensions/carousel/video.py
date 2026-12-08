"""图文转视频：把出好的每页图片做成竖屏轮播视频（推拉 + 左滑转场 + 背景音乐，无配音）。

输出 storage/ext/<任务>/carousel/carousel.mp4（1080×1920）。
每页停留：图集 3.5 秒（封面 2.5 秒）；长文按字数 3~7 秒。3:4 页面上下用模糊背景补满。
"""
from __future__ import annotations

import json
import random
import subprocess
from pathlib import Path

from loguru import logger

from extensions import adapter, settings

W, H, FPS = 1080, 1920, 30
XF = 0.4  # 转场时长


def _canvas(page: Path, out: Path) -> Path:
    """页面放到 1080×1920 画布：尺寸不同时用模糊放大的同一张图铺底。"""
    from PIL import Image, ImageFilter
    im = Image.open(page).convert("RGB")
    if im.size == (W, H):
        im.save(out)
        return out
    k = max(W / im.width, H / im.height)
    bg = im.resize((int(im.width * k) + 2, int(im.height * k) + 2)).crop((0, 0, W, H))
    bg = bg.filter(ImageFilter.GaussianBlur(40)).point(lambda v: int(v * 0.72))
    k2 = min(W / im.width, H / im.height)
    fg = im.resize((int(im.width * k2), int(im.height * k2)), Image.LANCZOS)
    bg.paste(fg, ((W - fg.width) // 2, (H - fg.height) // 2))
    bg.save(out)
    return out


def durations(job, n: int) -> list[float]:
    c = job.carousel or {}
    kinds = (json.loads((job.dir / "carousel" / "pages" / "pages.json").read_text(encoding="utf-8")).get("kinds")
             if (job.dir / "carousel" / "pages" / "pages.json").exists() else [])
    if c.get("kind") == "gallery":
        return [2.5 if i == 0 else 3.5 for i in range(n)]
    body = max(1, sum(1 for k in kinds if k == "body"))
    per = min(7.0, max(3.0, (c.get("words") or 0) / body / 60))  # 约 60 字/秒的扫读速度
    return [3.0 if (kinds[i:i + 1] or ["body"])[0] == "cover" else (4.0 if (kinds[i:i + 1] or [""])[0] == "end" else per)
            for i in range(n)]


def make(job, quality: str = "standard") -> dict:
    from renderers.hyperframes import hf
    info = job.state.get("carousel") or {}
    files = [Path(f) for f in info.get("files") or [] if Path(f).exists()]
    if not files:
        raise RuntimeError("还没有图文图片，先出图")
    work = job.dir / "carousel" / "_video"
    work.mkdir(parents=True, exist_ok=True)
    ff = settings.ffmpeg()
    durs = durations(job, len(files))
    clips = []
    for i, (f, d) in enumerate(zip(files, durs)):
        png = _canvas(f, work / f"c{i:02d}.png")
        n = int(round((d + XF) * FPS))
        z0, z1 = (1.0, 1.035) if i % 2 == 0 else (1.035, 1.0)
        # 先放大到 2 倍再 zoompan，避免推拉抖动
        vf = (f"scale={W * 2}:{H * 2},zoompan=z='{z0}+({z1}-{z0})*on/{n}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'"
              f":d={n}:s={W}x{H}:fps={FPS},format=yuv420p")
        out = work / f"c{i:02d}.mp4"
        subprocess.run([ff, "-y", "-loglevel", "error", "-loop", "1", "-i", str(png), "-vf", vf, "-frames:v", str(n),
                        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", str(out)], check=True)
        clips.append(out)
    # 左滑转场串起来（像手指滑动翻页）
    inputs, fc, prev, t = [], [], "[0:v]", 0.0
    for c in clips:
        inputs += ["-i", str(c)]
    for i in range(1, len(clips)):
        t += durs[i - 1]
        lab = f"[v{i}]"
        fc.append(f"{prev}[{i}:v]xfade=transition=slideleft:duration={XF}:offset={t:.3f}{lab}")
        prev = lab
    total = sum(durs) + XF
    silent = work / "video.mp4"
    cmd = [ff, "-y", "-loglevel", "error", *inputs]
    if fc:
        cmd += ["-filter_complex", ";".join(fc), "-map", prev]
    crf = {"draft": "26", "standard": "20", "high": "17"}.get(quality, "20")
    cmd += ["-c:v", "libx264", "-preset", "medium", "-crf", crf, "-pix_fmt", "yuv420p", "-r", str(FPS), str(silent)]
    subprocess.run(cmd, check=True)
    # 音轨：无配音，只有背景音乐（静音人声轨 + BGM 走同一套混音/响度）
    voice = work / "silence.wav"
    subprocess.run([ff, "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", f"{total:.3f}",
                    str(voice)], check=True)
    choice = job.state.get("bgm")
    bgms = adapter.bgm_files()
    bgm = None if choice == "none" else (Path(choice) if choice and Path(choice).exists()
                                         else (random.Random(job.id).choice(bgms) if bgms else None))
    out = job.dir / "carousel" / "carousel.mp4"
    if bgm:
        mix = hf.mix_audio(voice, bgm, work / "mix.m4a", total, bgm_db=-10)
        subprocess.run([ff, "-y", "-loglevel", "error", "-i", str(silent), "-i", str(mix), "-map", "0:v", "-map", "1:a",
                        "-c:v", "copy", "-c:a", "copy", "-shortest", str(out)], check=True)
    else:
        subprocess.run([ff, "-y", "-loglevel", "error", "-i", str(silent), "-c", "copy", str(out)], check=True)
    res = {"video": str(out), "duration": round(total, 2), "pages": len(files), "bgm": str(bgm) if bgm else None}
    job.update(carousel={**(job.state.get("carousel") or {}), "video": str(out), "video_duration": res["duration"]})
    logger.info(f"[carousel] 图文视频 {out}（{total:.1f}s）")
    return res
