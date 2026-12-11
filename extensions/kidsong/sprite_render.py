"""序列帧模式 · 一段的合成（子进程）：python -m extensions.kidsong.sprite_render spec.json out.mp4

背景（左右镜像拼接可无限平移）→ 角色组（按歌词时间换姿势、水上起伏/地面随拍轻跳）→ 吃水（用不含角色的背景水面盖住船底）/ 地面影子
→ 特效 → 前景视差 → 推近。输出无声 mp4（卡拉OK字幕和音乐在总合成里加）。
"""
from __future__ import annotations

import json
import math
import random
import subprocess
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

SHOT_H = {"wide": 0.28, "medium": 0.38, "close": 0.50}   # 和 sprite.SHOT_H 一致
SHOT_W = {"wide": 0.78, "medium": 0.92, "close": 1.05}
BASE_Y = {"water": 0.775, "ground": 0.80, "air": 0.60}
PAN_RATE = 95.0      # 像素/秒（和 sprite._pan_len 一致）


def ease(x: float) -> float:
    x = min(max(x, 0.0), 1.0)
    return x * x * (3 - 2 * x)


class Strip:
    """背景：缩放到画高后首尾羽化拼接（重叠 25%，不用镜像，避免对称接缝），按周期取模裁剪，平移永远接得上。"""

    def __init__(self, img: Image.Image, W: int, H: int):
        s = H / img.height
        b = img.convert("RGB").resize((round(img.width * s), H), Image.LANCZOS)
        self.bw = bw = b.width
        ov = int(bw * 0.25)
        self.p = p = bw - ov                       # 周期
        ramp = Image.linear_gradient("L").rotate(90, expand=True).resize((ov, H))   # 左黑右白：左边保留旧图，向右渐变成新图
        self.im = Image.new("RGB", (3 * p + bw, H))
        for k in range(4):
            x = k * p
            if k == 0:
                self.im.paste(b, (0, 0))
            else:
                self.im.paste(b.crop((ov, 0, bw, H)), (x + ov, 0))
                old = self.im.crop((x, 0, x + ov, H))
                self.im.paste(Image.composite(b.crop((0, 0, ov, H)), old, ramp), (x, 0))
        self.W = W

    def crop(self, x: float) -> Image.Image:
        x = self.p + int(x) % self.p              # 从第二个周期开始取，左右两侧的羽化结构一致
        return self.im.crop((x, 0, x + self.W, self.im.height))


class Sheet:
    def __init__(self, d: Path, defn: dict, shot: str, flip: bool, W: int, H: int):
        meta = json.loads((d / "meta.json").read_text(encoding="utf-8"))
        x0, y0, x1, y1 = meta["poses"][0]["box"]
        self.s = s = min(SHOT_H[shot] * H / max(1, y1 - y0), SHOT_W[shot] * W / max(1, x1 - x0))
        self.contact = defn["contact"]
        self.poses = []
        for k in range(4):
            im = Image.open(d / f"f{k}.png").convert("RGBA")
            im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
            ax, ay = meta["poses"][k]["anchor"]
            ax, ay = ax * s, ay * s
            if flip:
                im = im.transpose(Image.FLIP_LEFT_RIGHT)
                ax = im.width - ax
            bx0, by0, bx1, by1 = [v * s for v in meta["poses"][k]["box"]]
            self.poses.append({"im": im, "ax": ax, "ay": ay, "top": ay - (by1 - by0),
                               "h": by1 - by0, "w": bx1 - bx0})
        mini = Image.open(d / "f0.png").convert("RGBA")
        self.mini = mini.crop(mini.getchannel("A").getbbox() or (0, 0, mini.width, mini.height))


def triggers(beat: dict, a: float, b: float, words: list[dict], song_beats: list[float]) -> list[float]:
    if beat["line"] >= 0:
        ts = [w["start"] for w in words if w.get("line") == beat["line"] and a - 0.05 <= w["start"] < b]
    else:
        ts = [t for t in song_beats if a <= t < b][::2]
    return ts


def pose_at(beat: dict, t: float, trig: list[float], b: float) -> int:
    ps = beat["poses"] or [0]
    n = len(ps)
    mode = beat["mode"]
    if mode == "hold" or not trig:
        return ps[0]
    if mode == "hit":
        return ps[-1] if t >= trig[-1] - 0.04 else ps[0]
    if mode == "alternate":
        k = max([i for i, s in enumerate(trig) if s <= t] or [-1])
        return ps[k % n] if k >= 0 else ps[0]
    # cycle：每个触发点把姿势走一遍；最后一个之后按中位间隔继续循环
    gaps = [y - x for x, y in zip(trig, trig[1:])]
    per = min(max(float(np.median(gaps)) if gaps else 0.5, 0.35), 0.9)
    ext = list(trig)
    while ext[-1] + per < b:
        ext.append(ext[-1] + per)
    if t < ext[0]:
        return ps[0]
    k = max(i for i, s in enumerate(ext) if s <= t)
    nxt = ext[k + 1] if k + 1 < len(ext) else ext[k] + per
    ph = (t - ext[k]) / max(nxt - ext[k], 0.15)
    return ps[min(int(ph * n), n - 1)]


# ---------------- 特效 ----------------
def _note(d, x, y, s, col, al):
    d.ellipse([x - 11 * s, y - 8 * s, x + 11 * s, y + 8 * s], fill=col + (al,))
    d.line([(x + 9 * s, y), (x + 9 * s, y - 42 * s)], fill=col + (al,), width=max(2, int(5 * s)))
    d.line([(x + 9 * s, y - 42 * s), (x + 24 * s, y - 32 * s)], fill=col + (al,), width=max(2, int(5 * s)))


def _heart(d, x, y, s, col, al):
    r = 12 * s
    d.ellipse([x - 2 * r, y - r, x, y + r], fill=col + (al,))
    d.ellipse([x, y - r, x + 2 * r, y + r], fill=col + (al,))
    d.polygon([(x - 2 * r + 1, y + 3), (x + 2 * r - 1, y + 3), (x, y + 2.6 * r)], fill=col + (al,))


def _sparkle(d, x, y, r, col, al):
    pts = []
    for k in range(8):
        ang = k * math.pi / 4
        rr = r if k % 2 == 0 else r * 0.28
        pts.append((x + rr * math.cos(ang), y + rr * math.sin(ang)))
    d.polygon(pts, fill=col + (al,))


NOTE_COLS = [(232, 110, 120), (96, 160, 230), (250, 180, 60), (130, 190, 110), (180, 120, 220)]


def effects(lay: Image.Image, beat: dict, t: float, trig: list[float], a: float, b: float, grp: dict, rng_seed: int,
            mini: Image.Image | None):
    eff = beat.get("effect") or "none"
    if eff == "none":
        return
    d = ImageDraw.Draw(lay, "RGBA")
    W, H = lay.size
    gx, top, gw = grp["x"], grp["top"], grp["w"]
    if eff in ("notes", "hearts"):
        for k, s0 in enumerate(trig):
            age = t - s0
            if 0 <= age < 1.8:
                rnd = random.Random(rng_seed * 1000 + k)
                for j in range(2):
                    x = gx + rnd.uniform(-0.5, 0.5) * gw + 30 * math.sin(age * 4 + k + j)
                    y = top + 40 - age * 260 - j * 60
                    al = int(235 * min(1, age * 6) * (1 - age / 1.8))
                    col = NOTE_COLS[(k + j) % len(NOTE_COLS)] if eff == "notes" else (236, 96, 120)
                    (_note if eff == "notes" else _heart)(d, x, y, 2.2, col, al)
    elif eff == "sparkles":
        for k, s0 in enumerate(trig):
            age = t - s0
            if 0 <= age < 0.8:
                rnd = random.Random(rng_seed * 1000 + k)
                for j in range(3):
                    x = gx + rnd.uniform(-0.6, 0.6) * gw
                    y = top + rnd.uniform(-0.15, 0.6) * grp["h"]
                    r = 34 * math.sin(math.pi * age / 0.8) + 4
                    _sparkle(d, x, y, r, (255, 236, 150), int(240 * math.sin(math.pi * age / 0.8)))
    elif eff == "stars":
        rnd = random.Random(rng_seed)
        k_in = ease((t - a) / 0.6)
        for j in range(14):
            x, y = rnd.uniform(40, W - 40), rnd.uniform(60, H * 0.38)
            tw = 0.55 + 0.45 * math.sin(t * 5 + j * 1.7)
            _sparkle(d, x, y, rnd.uniform(12, 26) * tw, (255, 240, 170), int(230 * k_in * tw))
    elif eff == "splash":
        for k, s0 in enumerate(trig):
            age = t - s0
            if 0 <= age < 0.7:
                rnd = random.Random(rng_seed * 1000 + k)
                for j in range(7):
                    side = -1 if j % 2 else 1
                    vx = side * rnd.uniform(80, 220)
                    vy = -rnd.uniform(380, 620)
                    x = gx + side * gw * 0.35 + vx * age
                    y = grp["base"] - 20 + vy * age + 1100 * age * age
                    r = 9 * (1 - age / 0.7) + 3
                    d.ellipse([x - r, y - r, x + r, y + r], fill=(235, 248, 255, int(220 * (1 - age / 0.7))))
    elif eff == "bubble":
        st = trig[-1] if trig else a
        k_in = ease((t - st + 0.1) / 0.5)
        if k_in <= 0:
            return
        r = min(210.0, max(130.0, (top - 160) / 1.7)) * (0.6 + 0.4 * k_in)   # 头顶上方放得下多大就多大
        bx = min(max(gx + 0.12 * W, r + 40), W - r - 40)
        by = max(top - 0.8 * r - 70 - 20 * k_in, 0.8 * r + 110)              # 贴近头顶，离画面上沿至少 110px
        al = int(210 * k_in)
        for dx, dy, rr in [(-0.55, 1.25, 15), (-0.4, 1.0, 24)]:
            x, y = bx + dx * r, by + dy * r
            d.ellipse([x - rr, y - rr, x + rr, y + rr], fill=(255, 255, 255, al), outline=(170, 210, 235, al), width=3)
        d.ellipse([bx - r, by - r * 0.8, bx + r, by + r * 0.8], fill=(255, 255, 255, int(165 * k_in)), outline=(170, 210, 235, al), width=5)
        for dx, rr in [(-0.45, 0.22), (-0.15, 0.28), (0.2, 0.26), (0.48, 0.19)]:
            cx, cy = bx + dx * r, by + 0.32 * r
            d.ellipse([cx - rr * r, cy - rr * r * 0.6, cx + rr * r, cy + rr * r * 0.6], fill=(234, 242, 252, al))
        for j, (dx, dy) in enumerate([(-0.6, -0.4), (0.55, -0.45), (0.7, 0.1)]):
            _sparkle(d, bx + dx * r, by + dy * r, 16 + 4 * math.sin(t * 6 + j), (255, 220, 120), al)
        if mini is not None:
            ms = min(1.5 * r / max(1, mini.width), 0.95 * r / max(1, mini.height))
            m = mini.resize((max(1, int(mini.width * ms)), max(1, int(mini.height * ms))), Image.LANCZOS)
            m.putalpha(m.getchannel("A").point(lambda v: int(v * k_in)))
            lay.alpha_composite(m, (int(bx - m.width / 2), int(by + 0.3 * r - m.height + 6 * math.sin(t * 3))))


# ---------------- 主流程 ----------------
def main(spec_path: str, out: str) -> None:
    sp = json.loads(Path(spec_path).read_text(encoding="utf-8"))
    W, H, FPS = sp["W"], sp["H"], sp["FPS"]
    sec = sp["sec"]
    t0, t1 = sp["t0"], sp["t1"]
    sec_end = sec["end"]
    strip = Strip(Image.open(sp["bg"]), W, H)
    fg = None
    if sp["fg"]:
        f0 = Image.open(sp["fg"]).convert("RGBA")
        fs = 1.25 * W / f0.width
        fg = f0.resize((round(f0.width * fs), round(f0.height * fs)), Image.LANCZOS)
    sheets = {k: Sheet(Path(v), sp["sheet_defs"][k], sec["shot"], bool(sec["flip"]), W, H) for k, v in sp["sheets"].items()}
    lines = {l["idx"]: l for l in sp["lines"]}
    beats = sorted(sec["beats"], key=lambda b: (b["line"] >= 0, b["line"]))
    spans = []
    for k, bt in enumerate(beats):
        a = t0 if bt["line"] < 0 else max(t0, lines[bt["line"]]["start"] - 0.08)
        spans.append([bt, a])
    for k in range(len(spans)):
        spans[k].append(spans[k + 1][1] if k + 1 < len(spans) else t1)
    if spans:
        spans[0][1] = t0
    trig = [triggers(bt, a, b, sp["words"], sp["beats_song"]) for bt, a, b in spans]
    song_beats = sp["beats_song"]
    pan_dir = {"pan_right": 1, "pan_left": -1}.get(sec["camera"], 0)
    x_base = (strip.bw - W) / 2 - sp.get("set_pan", 0.0) / 2 + sp["pan0"]   # 整个场景的镜头行程居中放在一张背景里
    pos = lambda t: (sec["x_from"] + (sec["x_to"] - sec["x_from"]) * ease((t - t0) / max(0.5, sec_end - t0))) * W
    seed = int(sec["start"] * 1000)
    ff = sp.get("ffmpeg") or "ffmpeg"
    n = int(round((t1 - t0) * FPS))
    proc = subprocess.Popen([ff, "-loglevel", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}",
                             "-r", str(FPS), "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-bf", "0", "-g", "30",
                             "-pix_fmt", "yuv420p", out], stdin=subprocess.PIPE)
    for fi in range(n):
        t = t0 + fi / FPS
        k = max(i for i, (bt, a, b) in enumerate(spans) if a <= t) if spans else 0
        bt, a, b = spans[k]
        sh = sheets[bt["sheet"]]
        pz = sh.poses[pose_at(bt, t, trig[k], b)]
        cam_x = x_base + pan_dir * PAN_RATE * (t - t0) + (0 if pan_dir else 18 * math.sin((t - t0) / 3))
        canvas = strip.crop(cam_x).convert("RGBA")
        base = canvas.copy()
        gx = pos(t)
        gy = BASE_Y[sh.contact] * H
        ang = 0.0
        if sh.contact == "water":
            gy += 7 * math.sin(2 * math.pi * t / 1.7)
            ang = 1.2 * math.sin(2 * math.pi * t / 1.7 + 0.8)
        elif sh.contact == "ground":
            hop = max([0.0] + [math.exp(-(t - s) / 0.09) * (t - s < 0.3) for s in song_beats if 0 <= t - s < 0.3])
            gy -= 9 * hop
        else:
            gy += 14 * math.sin(2 * math.pi * t / 2.4)
        if bt["mode"] == "alternate" and sh.contact != "water":
            kk = max([i for i, s in enumerate(trig[k]) if s <= t] or [0])
            ang += (2.0 if kk % 2 == 0 else -2.0) * ease((t - (trig[k][kk] if trig[k] else a)) / 0.15) if trig[k] else 0
        im = pz["im"]
        if abs(ang) > 0.05:
            im = im.rotate(ang, resample=Image.BICUBIC, center=(pz["ax"], pz["ay"]))
        ox, oy = int(gx - pz["ax"]), int(gy - pz["ay"])
        if sh.contact == "ground":      # 地面影子
            sw = pz["w"] * 0.6
            sh_l = Image.new("RGBA", (int(sw) + 40, 60))
            ImageDraw.Draw(sh_l).ellipse([20, 18, sw + 20, 42], fill=(40, 50, 40, 70))
            sh_l = sh_l.filter(ImageFilter.GaussianBlur(6))
            canvas.alpha_composite(sh_l, (int(gx - sw / 2 - 20), int(gy - 30)))
        canvas.alpha_composite(im, (ox, oy))
        if sh.contact == "water":       # 吃水：用同位置不含角色的背景水面盖住船底（只盖在角色轮廓上）
            depth = int(min(max(0.17 * pz["h"], 40), 170))
            y_top = int(gy - depth)
            hgt = H - y_top            # 水线以下一直盖到画面底（桨叶入水）
            x0 = max(0, int(gx - pz["w"] / 2 - 160))
            x1 = min(W, int(gx + pz["w"] / 2 + 160))
            if x1 > x0 and y_top < H:
                region = base.crop((x0, y_top, x1, min(H, y_top + hgt))).filter(ImageFilter.GaussianBlur(1.5))
                m = Image.new("L", region.size, 0)
                dm = ImageDraw.Draw(m)
                for x in range(0, region.width, 6):
                    yy = 16 + 5 * math.sin((x + x0) / 38 + t * 5)
                    dm.line([(x, yy), (x, region.height)], fill=240, width=6)
                m = m.filter(ImageFilter.GaussianBlur(5))
                sil = Image.new("L", (W, H), 0)
                sil.paste(im.getchannel("A"), (ox, oy))
                sil = sil.crop((x0, y_top, x1, min(H, y_top + hgt))).filter(ImageFilter.MaxFilter(5))
                m = Image.fromarray((np.asarray(m, np.float32) * np.asarray(sil, np.float32) / 255).astype(np.uint8))
                canvas.paste(region.convert("RGBA"), (x0, y_top), m)
                dd = ImageDraw.Draw(canvas, "RGBA")
                dd.line([(gx - pz["w"] * 0.42, y_top + 18), (gx + pz["w"] * 0.42, y_top + 18)], fill=(255, 255, 255, 90), width=3)
                if bt["mode"] == "cycle":
                    for j, s0 in enumerate(trig[k]):
                        age = t - s0
                        if 0 <= age < 1.2:
                            r = 30 + age * 110
                            rx = gx - pz["w"] * 0.3 * (1 if not sec["flip"] else -1) - age * 60
                            dd.ellipse([rx - r, y_top + 30 - r * 0.18, rx + r, y_top + 30 + r * 0.18],
                                       outline=(255, 255, 255, int(150 * (1 - age / 1.2))), width=4)
        grp = {"x": gx, "top": gy - pz["h"], "w": pz["w"], "h": pz["h"], "base": gy}
        lay = Image.new("RGBA", (W, H))
        effects(lay, bt, t, trig[k], a, b, grp, seed + k, sh.mini if bt.get("effect") == "bubble" else None)
        canvas.alpha_composite(lay)
        if fg is not None:              # 前景：比背景移得快（近）
            fx = -0.125 * W - (2.2 * pan_dir * PAN_RATE * (t - t0)) % fg.width if pan_dir else -0.125 * W - 25 * math.sin((t - t0) / 3)
            fy = H - fg.height + int(0.08 * fg.height)
            canvas.alpha_composite(fg, (int(fx), fy))
            if pan_dir and fx + fg.width < W:
                canvas.alpha_composite(fg, (int(fx + fg.width), fy))
        frame = canvas.convert("RGB")
        if sec["camera"] == "push_in":
            z = 1 + 0.10 * ease((t - t0) / max(0.5, sec_end - t0))
            cw, ch = W / z, H / z
            cx = min(max(gx, cw / 2), W - cw / 2)
            cy = min(max(H * 0.58, ch / 2), H - ch / 2)
            frame = frame.crop((int(cx - cw / 2), int(cy - ch / 2), int(cx + cw / 2), int(cy + ch / 2))).resize((W, H), Image.BILINEAR)
        proc.stdin.write(frame.tobytes())
    proc.stdin.close()
    if proc.wait() != 0:
        raise SystemExit("ffmpeg 编码失败")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
