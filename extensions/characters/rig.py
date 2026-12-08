"""角色动画：一张合照 → 头部可动（点头/晃动）、眨眼、按配音逐字对口型。

角色组放在 extensions/characters/casts/<id>/cast.yaml（+ 原图）。不需要任何模型：
- 头部按多边形切成独立图层，头部底下的背景用 OpenCV 补画（只在头转动时露出一点边缘）；
- 对口型时先把原嘴补成皮肤，再画闭嘴/小张/大张三种嘴型；眨眼画眼皮。

两种画面：
- render_duo：双人合照（上半身），说话的人点头对口型，另一个人轻晃“听”。
- overlay_avatar：在任意镜头视频的右下角叠一个说话人的圆形头像（同样对口型）。
"""
from __future__ import annotations

import hashlib
import math
import subprocess
from functools import lru_cache
from pathlib import Path

import numpy as np
import yaml
from PIL import Image, ImageDraw, ImageFilter

from extensions import settings

CASTS = Path(__file__).with_name("casts")
CACHE = settings.STORAGE / "_cast"
SS = 4  # 叠加层超采样
LASH = (58, 36, 26)
MOUTH_DARK = (122, 38, 46)
TONGUE = (238, 128, 128)
FPS = 30


def _stable(s: str) -> int:
    return int(hashlib.md5(s.encode()).hexdigest()[:8], 16)


def list_casts() -> list[dict]:
    out = []
    for f in sorted(CASTS.glob("*/cast.yaml")):
        c = yaml.safe_load(f.read_text(encoding="utf-8"))
        out.append({"id": c["id"], "name": c.get("name", c["id"]),
                    "characters": {k: v.get("name", k) for k, v in c["characters"].items()}})
    return out


def split(cast: str) -> tuple[str, list[str] | None]:
    """"sisbro" → ("sisbro", None) 全员出演；"sisbro:girl" → ("sisbro", ["girl"]) 只让姐姐出演。"""
    base, _, who = cast.partition(":")
    return base, ([w for w in who.split("+") if w] or None)


def cast_options() -> dict[str, str]:
    """界面下拉：{cast 值: 显示名}，每个角色组给出「全员」和每个角色单独出演。"""
    out = {}
    for c in list_casts():
        chars = c["characters"]
        out[c["id"]] = f"{c['name']}（{'、'.join(chars.values())}对话）" if len(chars) > 1 else c["name"]
        if len(chars) > 1:
            for k, n in chars.items():
                out[f"{c['id']}:{k}"] = f"{c['name']} · 只有{n}（单人讲解）"
    return out


def is_solo(cast: str | None) -> bool:
    return bool(cast) and len(load(cast)["characters"]) == 1


@lru_cache(maxsize=16)
def load(cast_id: str) -> dict:
    """cast_id 可带成员后缀（sisbro:girl）：characters 只保留这些成员，其他（图片、姿势库、缓存目录）不变。"""
    base, members = split(cast_id)
    f = CASTS / base / "cast.yaml"
    if not f.exists():
        raise ValueError(f"没有这个角色组：{base}")
    c = yaml.safe_load(f.read_text(encoding="utf-8"))
    c["dir"] = f.parent
    c["base"] = base
    c["key"] = hashlib.md5(f.read_bytes() + (f.parent / c["image"]).read_bytes()).hexdigest()[:10]
    if members:
        bad = [m for m in members if m not in c["characters"]]
        if bad:
            raise ValueError(f"角色组 {base} 里没有：{'、'.join(bad)}")
        c["characters"] = {k: v for k, v in c["characters"].items() if k in members}
        if c.get("stage_order"):
            c["stage_order"] = [w for w in c["stage_order"] if w in members]
        c["order"] = [w for w in (c.get("order") or []) if w in members] or members
    return c


def voice_for(cast_id: str, speaker: str, lang: str) -> tuple[str | None, str | None]:
    """(voice, rate)；speaker 不在角色组里返回 (None, None)。"""
    c = load(cast_id)
    ch = c["characters"].get(speaker)
    if not ch:
        return None, None
    v = ch.get("voice") if lang.startswith("zh") else ch.get("voice_en") or ch.get("voice")
    return v, ch.get("rate")


def prompt_brief(cast_id: str) -> str:
    c = load(cast_id)
    lines = [f"角色组「{c.get('name')}」：{c.get('description', '')}"]
    for k, v in c["characters"].items():
        lines.append(f"- speaker=\"{k}\"（{v.get('name', k)}）：{v.get('persona', '')}")
    return "\n".join(lines)


# ---------------------------------------------------------------- 图层
class Rig:
    def __init__(self, cast_id: str):
        import cv2
        self.c = load(cast_id)
        self.dir = CACHE / self.c["base"] / self.c["key"]
        self.dir.mkdir(parents=True, exist_ok=True)
        src_img = Image.open(self.c["dir"] / self.c["image"]).convert("RGB")
        self.src = np.array(src_img)
        self.H, self.W = self.src.shape[:2]
        self.ch = {}
        for name, v in self.c["characters"].items():
            poly = [tuple(p) for p in v["poly"]]
            xs, ys = zip(*poly)
            self.ch[name] = {**v, "poly": poly, "bbox": (max(0, min(xs) - 10), max(0, min(ys) - 10),
                                                       min(self.W, max(xs) + 10), min(self.H, max(ys) + 10))}
            m = 40
            self.ch[name]["bbm"] = (max(0, min(xs) - m), max(0, min(ys) - m), min(self.W, max(xs) + m),
                                    min(self.H, max(v["pivot"][1], max(ys)) + m))
        order = self.c.get("order") or list(self.ch)
        self.order = order
        # 遮挡：画在上面的角色从下面角色的图层里扣掉
        masks = {n: self._poly_mask(self.ch[n]["poly"]) for n in order}
        for i, n in enumerate(order):
            for above in order[i + 1:]:
                masks[n] = np.where(masks[above] > 0, 0, masks[n])
        self.masks = masks
        bg_f = self.dir / "bg.png"
        if not bg_f.exists():
            hole = np.zeros((self.H, self.W), np.uint8)
            for n in order:
                hole |= (masks[n] > 0).astype(np.uint8) * 255
            hole = cv2.dilate(hole, np.ones((15, 15), np.uint8))
            for n in order:  # 下巴/脖子渐隐带保留原图，渐隐时原图叠原图，不露补色
                py = self.ch[n]["pivot"][1]
                band = np.zeros_like(hole)
                band[max(0, py - 110):py + 20, :] = 255
                hole = np.where((band > 0) & (self._poly_mask(self.ch[n]["poly"]) > 0), 0, hole).astype(np.uint8)
            Image.fromarray(cv2.inpaint(self.src, hole, 9, cv2.INPAINT_TELEA)).save(bg_f)
        self.bg = Image.open(bg_f).convert("RGBA")
        nonwhite = cv2.dilate((self.src.min(axis=2) < 245).astype(np.uint8) * 255, np.ones((3, 3), np.uint8))
        for n in order:
            f = self.dir / f"{n}.png"
            if not f.exists():
                self._layer(n, nonwhite).save(f)
            self.ch[n]["layer"] = Image.open(f).convert("RGBA")
            f2 = self.dir / f"{n}_nomouth.png"
            if not f2.exists():
                self._mouthless(self.ch[n]["layer"], n).save(f2)
            self.ch[n]["nomouth"] = Image.open(f2).convert("RGBA")
        self._variants: dict = {}

    def _poly_mask(self, poly, feather=0) -> np.ndarray:
        m = Image.new("L", (self.W, self.H), 0)
        ImageDraw.Draw(m).polygon(poly, fill=255)
        if feather:
            m = m.filter(ImageFilter.GaussianBlur(feather))
        return np.array(m)

    def _layer(self, n, nonwhite) -> Image.Image:
        c = self.ch[n]
        alpha = np.minimum(self.masks[n], nonwhite).astype(np.float32)
        alpha = np.minimum(alpha, self._poly_mask(c["poly"], feather=6).astype(np.float32))
        alpha = np.where(self.masks[n] > 0, alpha, 0)
        py = c["pivot"][1]
        ys = np.arange(self.H)[:, None].astype(np.float32)
        alpha = alpha * np.clip((py - 20 - ys) / 70.0, 0, 1)
        return Image.fromarray(np.dstack([self.src, alpha.astype(np.uint8)]))

    def _mouthless(self, img: Image.Image, n: str) -> Image.Image:
        import cv2
        mx, my = self.ch[n]["mouth"]
        arr = np.array(img)
        m = np.zeros((self.H, self.W), np.uint8)
        cv2.ellipse(m, (int(mx), int(my)), (40, 30), 0, 0, 360, 255, -1)
        arr[:, :, :3] = cv2.inpaint(np.ascontiguousarray(arr[:, :, :3]), m, 12, cv2.INPAINT_TELEA)
        return Image.fromarray(arr)

    def _skin(self, x, y):
        p = self.src[int(y) - 4:int(y) + 4, int(x) - 4:int(x) + 4].reshape(-1, 3)
        return tuple(int(v) for v in np.median(p, axis=0))

    def variant(self, n: str, blink: float, mouth: int | None) -> Image.Image:
        """blink: 0 睁 / 0.5 半闭 / 1 闭；mouth: None=原嘴，0 闭，1 小张，2 大张。"""
        key = (n, blink, mouth)
        if key in self._variants:
            return self._variants[key]
        c = self.ch[n]
        img = (c["nomouth"] if mouth is not None else c["layer"]).copy()
        _draw_face(img, c, blink, mouth, self._skin)
        img = img.crop(c["bbm"])  # 只保留头部附近（带边距），旋转/合成都在小图上做
        self._variants[key] = img
        return img

    # ------------------------------------------------------------ 动作
    def state(self, n: str, t: float, speaker: str | None, words: list[tuple[float, float]], seed: float = 0.0):
        return _motion(self.ch[n], n, t, speaker, words, seed)

    def frame(self, t: float, speaker: str | None, words, seed: float = 0.0, box=None) -> Image.Image:
        """合成一帧；box=(x0,y0,x1,y1) 时只合成该区域（快）。"""
        box = box or (0, 0, self.W, self.H)
        fr = self.bg.crop(box)
        for n in self.order:
            bx0, by0, bx1, by1 = self.ch[n]["bbm"]
            if bx1 <= box[0] or bx0 >= box[2] or by1 <= box[1] or by0 >= box[3]:
                continue
            blink, mouth, ang, bob = self.state(n, t, speaker, words, seed)
            lay = self.variant(n, blink, mouth)
            px, py = self.ch[n]["pivot"]
            _paste(fr, _rotate(lay, ang, (px - bx0, py - by0), bob * 0.6), bx0 - box[0], by0 - box[1])
        return fr


def _draw_face(img: Image.Image, c: dict, blink: float, mouth: int | None, skin_fn) -> None:
    """在 img（整张图层坐标）上画眼皮和嘴型；c 含 bbox / eyes / mouth。"""
    if not blink and mouth is None:
        return
    x0, y0, x1, y1 = c["bbox"]
    crop = img.crop((x0, y0, x1, y1))
    big = crop.resize((crop.width * SS, crop.height * SS), Image.LANCZOS)
    d = ImageDraw.Draw(big)
    if blink:
        for ex, ey, rx, ry in c["eyes"]:
            skin = skin_fn(ex, ey - ry - 10)
            cx, cy = (ex - x0) * SS, (ey - y0) * SS
            rx2, ry2 = (rx + 5) * SS, (ry + 5) * SS
            if blink >= 1:
                d.ellipse([cx - rx2, cy - ry2, cx + rx2, cy + ry2], fill=skin + (255,))
                d.arc([cx - rx * SS, cy - ry * SS * 0.5, cx + rx * SS, cy + ry * SS * 0.5], 10, 170,
                      fill=LASH, width=7 * SS)
            else:
                d.chord([cx - rx2, cy - ry2, cx + rx2, cy + ry2], 180, 360, fill=skin + (255,))
                d.line([cx - rx2 * 0.98, cy, cx + rx2 * 0.98, cy], fill=LASH, width=7 * SS)
    if mouth is not None:
        mx, my = c["mouth"]
        cx, cy = (mx - x0) * SS, (my - y0) * SS
        if mouth == 0:
            d.arc([cx - 18 * SS, cy - 14 * SS, cx + 18 * SS, cy + 8 * SS], 20, 160, fill=LASH, width=4 * SS)
        else:
            w, h = (16, 11) if mouth == 1 else (20, 20)
            box = [cx - w * SS, cy - h * SS * 0.6, cx + w * SS, cy + h * SS]
            d.ellipse(box, fill=MOUTH_DARK, outline=LASH, width=3 * SS)
            d.chord([box[0] + 4 * SS, cy + h * SS * 0.2, box[2] - 4 * SS, box[3] - 2 * SS], 0, 180,
                    fill=TONGUE)
    img.paste(big.resize(crop.size, Image.LANCZOS), (x0, y0))


def _motion(c: dict, n: str, t: float, speaker: str | None, words: list[tuple[float, float]], seed: float = 0.0):
    """(blink, mouth, 头部角度, 头部上下) —— 说话时对口型+点头，平时眨眼和轻晃。"""
    mouth, nod = None, 0.0
    if n == speaker and words and words[0][0] - 0.1 <= t <= words[-1][1] + 0.1:
        mouth = 0
        for s, e in words:
            if s <= t <= e:
                ph = (t - s) / max(0.08, e - s)
                mouth = 2 if math.sin(ph * math.pi) > 0.6 else 1
                break
        nod = math.sin((t - words[0][0]) * 2 * math.pi * 1.1) * 2.2
    blink = 0.0
    period = 3.1 + (_stable(n) % 7) * 0.13
    for b in c.get("blinks") or []:
        for k in range(0, 6):
            dt = t - (b + k * period * 3 + seed)
            if 0 <= dt < 0.05 or 0.15 <= dt < 0.2:
                blink = max(blink, 0.5)
            elif 0.05 <= dt < 0.15:
                blink = 1.0
    ph = float(c.get("phase", 0))
    sway = math.sin(t * 2 * math.pi * 0.35 + ph) * 1.2
    bob = math.sin(t * 2 * math.pi * 0.5 + ph * 0.6) * 3
    return blink, mouth, nod + sway, bob


def _rotate(img: Image.Image, ang: float, center, dy: float) -> Image.Image:
    """绕 center 逆时针转 ang 度并下移 dy（OpenCV，比 PIL 快一个数量级）。"""
    import cv2
    m = cv2.getRotationMatrix2D((float(center[0]), float(center[1])), ang, 1.0)
    m[1, 2] += dy
    arr = cv2.warpAffine(np.asarray(img), m, img.size, flags=cv2.INTER_LINEAR,
                         borderMode=cv2.BORDER_CONSTANT, borderValue=(0, 0, 0, 0))
    return Image.fromarray(arr)


def _paste(dst: Image.Image, src: Image.Image, x: int, y: int) -> None:
    """alpha 合成 src 到 dst 的 (x, y)，自动裁掉越界部分。"""
    sx0, sy0 = max(0, -x), max(0, -y)
    sx1, sy1 = min(src.width, dst.width - x), min(src.height, dst.height - y)
    if sx1 <= sx0 or sy1 <= sy0:
        return
    dst.alpha_composite(src, (x + sx0, y + sy0), (sx0, sy0, sx1, sy1))


@lru_cache(maxsize=4)
def rig(cast_id: str) -> Rig:
    return Rig(cast_id)


def _encode(frames, size, out: Path, fps: int = FPS) -> Path:
    w, h = size
    p = subprocess.Popen([settings.ffmpeg(), "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24",
                          "-s", f"{w}x{h}", "-r", str(fps), "-i", "-", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                          "-crf", "17", "-preset", "veryfast", str(out)], stdin=subprocess.PIPE)
    for im in frames:
        p.stdin.write(im.convert("RGB").tobytes())
    p.stdin.close()
    if p.wait() != 0:
        raise RuntimeError("角色动画编码失败")
    return out


def render_duo(cast_id: str, out: Path, duration: float, speaker: str | None,
               words: list[tuple[float, float]]) -> tuple[Path, int, int]:
    """双人上半身合照动画（无声），返回 (mp4, 宽, 高)。"""
    r = rig(cast_id)
    x0, y0, x1, y1 = r.c.get("crop") or (0, 0, r.W, r.H)
    w, h = (x1 - x0) // 2 * 2, (y1 - y0) // 2 * 2
    n = max(1, int(round(duration * FPS)))
    seed = (_stable(Path(out).name + str(duration)) % 100) / 37.0
    frames = (r.frame(i / FPS, speaker, words, seed, box=(x0, y0, x0 + w, y0 + h)) for i in range(n))
    return _encode(frames, (w, h), Path(out)), w, h


def overlay_avatar(cast_id: str, video: Path, out: Path, duration: float, speaker: str,
                   words: list[tuple[float, float]], size: tuple[int, int], diameter: int = 260,
                   pos: tuple[int, int] | None = None, ring: str = "#ffffff") -> Path:
    """在镜头视频上叠说话人的圆形头像（对口型），默认放右下、字幕区上方。"""
    W, H = size
    src = avatar_source(cast_id, speaker)
    D = diameter
    px, py = pos or (W - D - 36, int(H * 0.79) - D - 70)
    mask = Image.new("L", (D * 4, D * 4), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, D * 4 - 1, D * 4 - 1], fill=255)
    mask = mask.resize((D, D), Image.LANCZOS)
    rim = Image.new("RGBA", (D + 16, D + 16), (0, 0, 0, 0))
    big = Image.new("RGBA", ((D + 16) * 4, (D + 16) * 4), (0, 0, 0, 0))
    ImageDraw.Draw(big).ellipse([0, 0, (D + 16) * 4 - 1, (D + 16) * 4 - 1], fill=ring)
    rim = big.resize((D + 16, D + 16), Image.LANCZOS)
    shadow = Image.new("RGBA", (D + 60, D + 60), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).ellipse([22, 32, D + 38, D + 48], fill=(0, 0, 0, 70))
    shadow = shadow.filter(ImageFilter.GaussianBlur(10))
    seed = (_stable(Path(out).name + str(duration)) % 100) / 37.0
    PW, PH = D + 60, D + 60 + 40  # 头像小画布（多留 40px 做弹入）
    n = max(1, int(round(duration * FPS)))
    p = subprocess.Popen([settings.ffmpeg(), "-y", "-loglevel", "error", "-i", str(video),
                          "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{PW}x{PH}", "-r", str(FPS), "-i", "-",
                          "-filter_complex", f"[0:v]fps={FPS},scale={W}:{H}[b];[b][1:v]overlay={px - 30}:{py - 30}:eof_action=repeat[v]",
                          "-map", "[v]", "-t", f"{duration:.3f}", "-c:v", "libx264", "-pix_fmt", "yuv420p",
                          "-crf", "17", "-preset", "veryfast", str(out)], stdin=subprocess.PIPE)
    try:
        for i in range(n):
            t = i / FPS
            head = src(t, speaker, words, seed).resize((D, D), Image.LANCZOS)
            k = min(1.0, t / 0.35)  # 入场：前 0.35 秒从下方弹入并淡入
            dy = int((1 - k) ** 3 * 40)
            patch = Image.new("RGBA", (PW, PH), (0, 0, 0, 0))
            patch.alpha_composite(shadow, (0, dy))
            patch.alpha_composite(rim, (22, 22 + dy))
            av = Image.new("RGBA", (D, D), (255, 255, 255, 255))
            av.alpha_composite(head)
            av.putalpha(mask)
            patch.alpha_composite(av, (30, 30 + dy))
            if k < 1:
                patch.putalpha(patch.getchannel("A").point(lambda v, k=k: int(v * k)))
            p.stdin.write(patch.tobytes())
    finally:
        p.stdin.close()
    if p.wait() != 0:
        raise RuntimeError("头像叠加失败")
    return Path(out)


# ---------------------------------------------------------------- 姿势库（单人透明 PNG）
def has_poses(cast_id: str) -> bool:
    c = load(cast_id)
    return bool(c.get("poses")) and all(n in c["poses"] for n in c["characters"])


def pose_names(cast_id: str, who: str) -> dict[str, str]:
    """{姿势名: 描述}"""
    c = load(cast_id)
    files = (c.get("poses") or {}).get(who, {}).get("files") or {}
    return {k: (v.get("desc", k) if isinstance(v, dict) else k) for k, v in files.items()}


class PoseRig:
    """一个角色的姿势库：每个姿势切成身体层 + 头部层（头部可转、眨眼、对口型）。"""

    def __init__(self, cast_id: str, who: str):
        import cv2
        c = load(cast_id)
        self.who = who
        self.p = dict(c["poses"][who])
        self.p.update({k: c["characters"][who].get(k) for k in ("blinks", "phase")})
        self.dir = CACHE / c["base"] / c["key"] / f"pose_{who}"
        self.dir.mkdir(parents=True, exist_ok=True)
        src_dir = c["dir"] / self.p["dir"]
        self.poses = {}
        poly = [tuple(x) for x in self.p["poly"]]
        xs, ys = zip(*poly)
        px, py = self.p["pivot"]
        for name, v in self.p["files"].items():
            f = v["file"] if isinstance(v, dict) else v
            img = Image.open(src_dir / f).convert("RGBA")
            W, H = img.size
            self.W, self.H = W, H
            self.p["bbox"] = (max(0, min(xs) - 10), max(0, min(ys) - 10), min(W, max(xs) + 10), min(H, max(ys) + 10))
            self.p["bbm"] = (max(0, min(xs) - 40), max(0, min(ys) - 40), min(W, max(xs) + 40), min(H, max(py, max(ys)) + 40))
            files = {k: self.dir / f"{name}_{k}.png" for k in ("head", "body", "nomouth")}
            if not all(x.exists() for x in files.values()):
                arr = np.array(img)
                m = Image.new("L", (W, H), 0)
                ImageDraw.Draw(m).polygon(poly, fill=255)
                hard = np.array(m)
                soft = np.array(m.filter(ImageFilter.GaussianBlur(6))).astype(np.float32)
                yy = np.arange(H)[:, None].astype(np.float32)
                fade = np.clip((py - 20 - yy) / 70.0, 0, 1)
                a = arr[:, :, 3].astype(np.float32)
                head = arr.copy()
                head[:, :, 3] = (np.minimum(a, soft) * fade).astype(np.uint8)
                body = arr.copy()
                # 头部（渐隐带以上）从身体层扣掉；渐隐带内保留原图，转头时不会露洞
                cut = (hard > 0) & (yy < py - 90)
                body[:, :, 3] = np.where(cut, 0, arr[:, :, 3])
                Image.fromarray(head).save(files["head"])
                Image.fromarray(body).save(files["body"])
                mk = np.zeros((H, W), np.uint8)
                mx, my = self.p["mouth"]
                cv2.ellipse(mk, (int(mx), int(my)), (36, 28), 0, 0, 360, 255, -1)
                nm = head.copy()
                nm[:, :, :3] = cv2.inpaint(np.ascontiguousarray(head[:, :, :3]), mk, 12, cv2.INPAINT_TELEA)
                Image.fromarray(nm).save(files["nomouth"])
            self.poses[name] = {k: Image.open(x).convert("RGBA") for k, x in files.items()}
            self.poses[name]["src"] = np.array(img)
        self._variants: dict = {}

    def _skin_fn(self, pose):
        src = self.poses[pose]["src"]

        def f(x, y):
            p = src[int(y) - 4:int(y) + 4, int(x) - 4:int(x) + 4, :3].reshape(-1, 3)
            return tuple(int(v) for v in np.median(p, axis=0))
        return f

    def variant(self, pose: str, blink: float, mouth: int | None) -> Image.Image:
        key = (pose, blink, mouth)
        if key not in self._variants:
            ps = self.poses[pose]
            img = (ps["nomouth"] if mouth is not None else ps["head"]).copy()
            _draw_face(img, self.p, blink, mouth, self._skin_fn(pose))
            self._variants[key] = img.crop(self.p["bbm"])
        return self._variants[key]

    def frame(self, pose: str, t: float, speaker: str | None, words, seed: float = 0.0) -> Image.Image:
        """整张姿势画布（RGBA，透明底）。"""
        pose = pose if pose in self.poses else "idle" if "idle" in self.poses else next(iter(self.poses))
        blink, mouth, ang, bob = _motion(self.p, self.who, t, speaker, words, seed)
        fr = self.poses[pose]["body"].copy()
        bx0, by0, _, _ = self.p["bbm"]
        px, py = self.p["pivot"]
        _paste(fr, _rotate(self.variant(pose, blink, mouth), ang, (px - bx0, py - by0), bob * 0.6), bx0, by0)
        return fr


@lru_cache(maxsize=8)
def pose_rig(cast_id: str, who: str) -> PoseRig:
    return PoseRig(cast_id, who)


def _extent(r: "PoseRig", pose: str | None = None) -> tuple[int, int, int, int]:
    """角色不透明区域范围：pose=None 时取所有姿势的并集（含伸出的手臂）。"""
    key = ("_ext", pose)
    if key not in r._variants:
        boxes = []
        for name, ps in r.poses.items():
            if pose and name != pose:
                continue
            ys, xs = np.where(ps["src"][:, :, 3] > 20)
            boxes.append((xs.min(), ys.min(), xs.max(), ys.max()))
        r._variants[key] = (min(b[0] for b in boxes), min(b[1] for b in boxes),
                            max(b[2] for b in boxes), max(b[3] for b in boxes))
    return r._variants[key]


def render_stage(cast_id: str, out: Path, duration: float, speaker: str | None, words: list[tuple[float, float]],
                 poses: dict | None = None, who: list[str] | None = None) -> tuple[Path, int, int]:
    """全身站位画面（无声）：who 只有一个角色时为单人，否则按 stage_order 并排（按身体宽度紧凑排，
    伸出的手臂可以越过对方，说话人画在最上层）。返回 (mp4, 宽, 高)。"""
    c = load(cast_id)
    who = [w for w in (who or c.get("stage_order") or list(c["characters"])) if w in c["characters"]] or list(c["characters"])
    poses = poses or {}
    rigs = {w: pose_rig(cast_id, w) for w in who}
    gap = 40
    # 每个角色的 x 偏移：身体（idle 范围）一个挨一个
    offs, x = {}, 0
    for k, w in enumerate(who):
        bx0, _, bx1, _ = _extent(rigs[w], "idle" if "idle" in rigs[w].poses else None)
        offs[w] = x - bx0
        x = offs[w] + bx1 + gap
    ext = [_extent(rigs[w]) for w in who]
    left = min(e[0] + offs[w] for e, w in zip(ext, who)) - 20
    right = max(e[2] + offs[w] for e, w in zip(ext, who)) + 20
    top = min(e[1] for e in ext) - 20
    bottom = max(e[3] for e in ext) + 20
    s = min(1.0, 1500 / max(1, bottom - top))  # 输出高度最多 1500 像素
    CWd, CHd = int((right - left) * s) // 2 * 2, int((bottom - top) * s) // 2 * 2
    n = max(1, int(round(duration * FPS)))
    seed = (_stable(Path(out).name + str(duration)) % 100) / 37.0
    draw_order = [w for w in who if w != speaker] + [w for w in who if w == speaker]

    def frames():
        for i in range(n):
            t = i / FPS
            canvas = Image.new("RGBA", (int((right - left)), int(bottom - top)), (255, 255, 255, 255))
            for w in draw_order:
                r = rigs[w]
                fr = r.frame(poses.get(w) or "idle", t, speaker, words, seed + who.index(w))
                dy = int(round(math.sin(t * 2 * math.pi * 0.45 + float(r.p.get("phase") or 0)) * 4))
                _paste(canvas, fr, int(offs[w] - left), int(-top + dy))
            if s != 1.0:
                canvas = canvas.resize((CWd, CHd), Image.BILINEAR)
            else:
                canvas = canvas.crop((0, 0, CWd, CHd))
            yield canvas

    return _encode(frames(), (CWd, CHd), Path(out)), CWd, CHd


def avatar_source(cast_id: str, who: str):
    """头像来源：有姿势库用单人 idle（干净正脸），否则用合照。返回 (frame_fn(t, speaker, words, seed)->RGBA 方图)。"""
    if has_poses(cast_id):
        r = pose_rig(cast_id, who)
        box = tuple(r.p.get("avatar") or r.p["bbm"])

        def fn(t, speaker, words, seed):
            fr = r.frame("idle", t, speaker, words, seed).crop(box)
            bg = Image.new("RGBA", fr.size, (255, 255, 255, 255))
            bg.alpha_composite(fr)
            return bg
        return fn
    r = rig(cast_id)
    box = tuple(r.ch[who]["avatar"])
    return lambda t, speaker, words, seed: r.frame(t, speaker, words, seed, box=box)
