"""序列帧图像处理：切 2×2 格、抠绿幕/品红幕、去溢色、算每个姿势的锚点（实心部分的底边中点）。"""
from __future__ import annotations

import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


def _cbcr(rgb):
    r, g, b = [rgb[..., i].astype(np.float32) for i in range(3)]
    return 128 - 0.1687 * r - 0.3313 * g + 0.5 * b, 128 + 0.5 * r - 0.4187 * g - 0.0813 * b


def key_color(rgb: np.ndarray) -> np.ndarray:
    """幕布色：只取上面两个角（前景素材的植物长在下面两个角里）。"""
    c = np.concatenate([rgb[:12, :12].reshape(-1, 3), rgb[:12, -12:].reshape(-1, 3)])
    return np.median(c, axis=0).astype(np.float32)


def key(rgb: np.ndarray, kc: np.ndarray | None = None, lo: float = 18, hi: float = 42) -> np.ndarray:
    """按 CbCr 到幕布色的距离抠像，只保留大块前景，边缘去溢色。返回 RGBA uint8。"""
    kc = key_color(rgb) if kc is None else kc
    cb, cr = _cbcr(rgb)
    kcb, kcr = _cbcr(kc[None, None])
    d = np.sqrt((cb - kcb) ** 2 + (cr - kcr) ** 2)
    a = np.clip((d - lo) / (hi - lo), 0, 1)
    m = (a > 0.5).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(m, 8)
    keep = np.zeros(n, bool)
    keep[1:] = st[1:, cv2.CC_STAT_AREA] > 400
    a = a * cv2.dilate(keep[lab].astype(np.uint8), np.ones((5, 5), np.uint8)).astype(np.float32)
    out = rgb.astype(np.float32).copy()
    if kc[1] >= kc[0] and kc[1] >= kc[2]:            # 绿幕：边缘 G 不超过 max(R,B)
        edge = a < 0.98
        lim = np.maximum(out[..., 0], out[..., 2])
        out[..., 1] = np.where(edge, np.minimum(out[..., 1], lim), out[..., 1])
    else:                                            # 品红幕：R、B 同时高于 G 的部分是溢色
        spill = np.clip(np.minimum(out[..., 0], out[..., 2]) - out[..., 1], 0, None)
        out[..., 0] -= spill
        out[..., 2] -= spill
        a = cv2.erode(a, np.ones((3, 3), np.uint8))
    a = cv2.GaussianBlur(a, (3, 3), 0)
    return np.dstack([out, a * 255]).clip(0, 255).astype(np.uint8)


def key_file(src: Path, dst: Path) -> Path:
    """抠整张前景素材；抠完一半以上还不透明说明幕布不对，报错（不用这张前景）。"""
    rgb = np.array(Image.open(src).convert("RGB"))
    out = key(rgb)
    if (out[..., 3] > 128).mean() > 0.5:
        raise RuntimeError("前景素材抠像失败（背景不是纯色幕布）")
    Image.fromarray(out).save(dst)
    return dst


def cells(img: Path) -> list[np.ndarray]:
    im = np.array(Image.open(img).convert("RGB"))
    h, w = im.shape[:2]
    ch, cw = h // 2, w // 2
    return [im[r * ch:(r + 1) * ch, c * cw:(c + 1) * cw] for r in range(2) for c in range(2)]


def solid(alpha: np.ndarray) -> dict | None:
    """实心部分：每行不透明像素 > 最宽行 8% 的行（细的桨杆、手指、发丝不算）。"""
    m = alpha > 128
    cnt = m.sum(1)
    if cnt.max() == 0:
        return None
    rows = np.where(cnt > 0.08 * cnt.max())[0]
    y0, y1 = int(rows.min()), int(rows.max())
    cols = np.where(m[rows].any(0))[0]
    band = rows[rows >= y1 - 0.25 * (y1 - y0)]
    ys, xs = np.nonzero(m[band])
    cx = float(xs.mean()) if len(xs) else float(cols.mean())
    return {"box": [int(cols.min()), y0, int(cols.max()), y1], "anchor": [round(cx, 1), y1]}


def check_sheet(img: Path) -> list[str]:
    """自动检查：绿幕、每格不空、不碰格子边缘。"""
    probs = []
    names = ["左上", "右上", "左下", "右下"]
    full = np.array(Image.open(img).convert("RGB"))
    kc = key_color(full)
    hsv = cv2.cvtColor(np.uint8([[kc]]), cv2.COLOR_RGB2HSV)[0, 0]
    if not (45 <= hsv[0] <= 85 and hsv[1] > 120):
        return ["背景不是纯绿色绿幕"]
    for k, c in enumerate(cells(img)):
        a = key(c, kc)[..., 3]
        cov = (a > 128).mean()
        if cov < 0.02:
            probs.append(f"第{k + 1}格（{names[k]}）是空的或几乎没有内容")
            continue
        e = 4
        edge = np.concatenate([a[:e].ravel(), a[-e:].ravel(), a[:, :e].ravel(), a[:, -e:].ravel()])
        if (edge > 128).sum() > 40:
            probs.append(f"第{k + 1}格（{names[k]}）有东西碰到或超出了格子边缘，要整组缩小、四周留空")
    return probs


def cut_sheet(img: Path, d: Path) -> dict:
    """切成 f0..f3.png（各自保留整格画布）+ meta.json（每格实心框和锚点）。"""
    full = np.array(Image.open(img).convert("RGB"))
    kc = key_color(full)
    meta = {"poses": []}
    for k, c in enumerate(cells(img)):
        rgba = key(c, kc)
        Image.fromarray(rgba).save(d / f"f{k}.png")
        s = solid(rgba[..., 3]) or {"box": [0, 0, c.shape[1], c.shape[0]], "anchor": [c.shape[1] / 2, c.shape[0]]}
        meta["poses"].append(s)
    meta["size"] = [int(full.shape[1] // 2), int(full.shape[0] // 2)]
    (d / "meta.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
    return meta
