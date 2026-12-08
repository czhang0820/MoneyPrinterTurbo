"""风格样片（完整效果）：全屏图片推近 + 要点卡 + 金句卡，经 master 模板合成（皮肤、转场、字幕都按风格），
不配音（静音），用于挑风格。输出 storage/ext/_previews/<style_id>/reel_<hash>.mp4 + .png（三镜截图拼图）。

python -m extensions.style_reel [风格id ...]   不给 id 就渲染全部风格
"""
from __future__ import annotations

import hashlib
import json
import subprocess
import sys
from pathlib import Path

from extensions import catalog, settings
from renderers.hyperframes import hf

SAMPLE_IMG = settings.STORAGE / "_previews" / "_sample.png"  # 任意一张竖图；没有就第一镜改用标题卡
SHOTS = [
    {"kind": "image", "spec": {"kicker": "样片", "heading": "雨滴里的光", "move": "in"}, "dur": 3.2,
     "say": "阳光照进雨滴，折射又反射"},
    {"kind": "card", "spec": {"layout": "points", "kicker": "三个要点", "heading": "彩虹是怎么来的",
                              "items": ["阳光进入雨滴", "在里面反射一次", "按角度分出七色"],
                              "highlight": ["反射", "七色"]}, "dur": 3.4, "say": "三步看懂彩虹是怎么来的"},
    {"kind": "card", "spec": {"layout": "quote", "heading": "彩虹其实是一个完整的圆",
                              "highlight": ["完整的圆"]}, "dur": 3.0, "say": "其实彩虹本来是一个完整的圆"},
]


def _words(text: str, start: float, end: float, seg: int) -> list[dict]:
    """把一句话按 2 个字切成假的词级时间（只为展示字幕效果）。"""
    parts = [text[i:i + 2] for i in range(0, len(text), 2) if text[i:i + 2].strip("，。 ")]
    step = (end - start) / max(1, len(parts))
    return [{"text": p.strip("，。"), "start": round(start + k * step, 3), "end": round(start + (k + 1) * step - 0.03, 3),
             "seg": seg, "punct": p[-1] if p[-1] in "，。" else ""} for k, p in enumerate(parts)]


def reel(style_id: str, force: bool = False, W: int = 1080, H: int = 1920) -> dict:
    st = catalog.style(style_id)
    img = SAMPLE_IMG if SAMPLE_IMG.exists() else None
    key = hashlib.md5(json.dumps([st, SHOTS, bool(img), W, H], ensure_ascii=False, sort_keys=True,
                                 default=str).encode()).hexdigest()[:10]
    d = settings.STORAGE / "_previews" / style_id
    mp4, png = d / f"reel_{key}.mp4", d / f"reel_{key}.png"
    if mp4.exists() and png.exists() and not force:
        return {"mp4": str(mp4), "png": str(png)}
    d.mkdir(parents=True, exist_ok=True)
    work = d / f"reel_work_{key}"
    shots, words, t = [], [], 0.0
    tr = float((st.get("transition") or {}).get("duration", 0.35))
    ctx = {"size": (W, H), "quality": "draft"}
    for i, sh in enumerate(SHOTS):
        out = work / f"s{i}"
        done = sorted(out.glob("*.mp4")) if out.exists() else []
        if done and not force:
            video = done[0]
        elif sh["kind"] == "image" and img:
            from extensions.visuals.ai_image import kenburns
            video = kenburns(img, sh["spec"], st, sh["dur"] + tr, out, ctx, "img", seed=1)
        else:
            spec = sh["spec"] if sh["kind"] == "card" else {"layout": "title", **sh["spec"]}
            video = hf.render_card(spec, st, sh["dur"] + tr, out, out / "card.mp4", W=W, H=H, quality="draft")
        shots.append({"video": str(video), "start": round(t, 3), "duration": sh["dur"]})
        words += _words(sh["say"], t + 0.25, t + sh["dur"] - 0.2, i)
        t += sh["dur"]
    silent = work / "silent.m4a"
    subprocess.run([settings.ffmpeg(), "-y", "-loglevel", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo",
                    "-t", f"{t:.2f}", "-c:a", "aac", str(silent)], check=True)
    hf.compose(shots, silent, words, st, t, work / "compose", mp4, W=W, H=H, quality="draft")
    # 三镜各取一帧拼成一张图
    from PIL import Image
    frames = []
    for i, sh in enumerate(shots):
        f = work / f"f{i}.png"
        hf.first_frame(mp4, f, at=sh["start"] + sh["duration"] * 0.75)
        frames.append(Image.open(f).convert("RGB").resize((W // 3, H // 3)))
    sheet = Image.new("RGB", (len(frames) * (W // 3 + 12) - 12, H // 3), "#ffffff")
    for i, f in enumerate(frames):
        sheet.paste(f, (i * (W // 3 + 12), 0))
    sheet.save(png)
    return {"mp4": str(mp4), "png": str(png)}


if __name__ == "__main__":
    ids = [a for a in sys.argv[1:] if not a.startswith("--")] or list(catalog.styles())
    for sid in ids:
        r = reel(sid, force="--force" in sys.argv)
        print(sid, r["png"])
