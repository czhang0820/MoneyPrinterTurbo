"""歌词强制对齐（torchaudio MMS_FA，CTC）：按“应唱的歌词顺序”给每个词打时间。

Whisper 转写在轮唱 / 重叠人声时会把另一声部的词记进来、时间塌成 0；而字幕要跟主唱走。
做法：
1. 用户歌词拆成行；人声分块（静音 ≥ 2.5s 断开）。
2. 唱了哪些行、什么顺序：以 Whisper 听到的行为准（映射到最像的歌词行），中间漏听的按歌词循环顺序补齐（sung_sequence）。
3. 每块用 CTC 强制对齐（静音和其他声部由 blank 吸收），得到词的起止时间；词尾延到下一个词开头（间隔 < 0.35s）。
没有歌词或对齐失败时返回 None，调用方保留 Whisper 结果。
"""
from __future__ import annotations

import re
from functools import lru_cache

import numpy as np
from loguru import logger

SR = 16000
FRAME = 320 / SR  # MMS_FA 每帧 20ms


@lru_cache(maxsize=1)
def _bundle():
    import torchaudio
    b = torchaudio.pipelines.MMS_FA
    model = b.get_model(with_star=False)
    model.eval()
    return b, model, b.get_tokenizer(), b.get_aligner()


def _key(w: str) -> str:
    return re.sub(r"[^a-z']", "", w.lower().replace("’", "'"))


def lyric_lines(lyrics: str) -> list[list[str]]:
    """歌词 → 行 → 显示用的词（保留标点）。"""
    out = []
    for ln in lyrics.splitlines():
        toks = [t for t in re.findall(r"[A-Za-z’']+[,.!?;:]*", ln) if _key(t)]
        if toks:
            out.append(toks)
    return out


def blocks_of(voc: np.ndarray, gap: float = 2.5, thr_db: float = -40) -> list[tuple[float, float]]:
    hop = int(0.05 * SR)
    n = len(voc) // hop
    r = np.sqrt(np.mean(voc[: n * hop].reshape(n, hop) ** 2, axis=1) + 1e-12)
    db = 20 * np.log10(r / (r.max() + 1e-12))
    on = db > thr_db
    out: list[list[float]] = []
    for i in np.flatnonzero(on):
        t = i * 0.05
        if out and t - out[-1][1] <= gap:
            out[-1][1] = t + 0.05
        else:
            out.append([t, t + 0.05])
    return [(max(0.0, a - 0.3), min(len(voc) / SR, b + 0.3)) for a, b in out if b - a > 1.0]


def _match(text: str, lines: list[list[str]]) -> tuple[int, float]:
    """转写的一行 → 最像的歌词行号与相似度。"""
    import difflib
    a = [_key(w) for w in text.split()]
    best = max(range(len(lines)), key=lambda i: difflib.SequenceMatcher(None, a, [_key(w) for w in lines[i]]).ratio())
    return best, difflib.SequenceMatcher(None, a, [_key(w) for w in lines[best]]).ratio()


def sung_sequence(lines: list[list[str]], heard: list[dict], blocks: list[tuple[float, float]]) -> list[tuple]:
    """按 Whisper 听到的行确定“唱了哪些行、什么顺序”，再补上漏听的行。

    heard：[{text,start,end}]（Whisper 行）。返回 [(块号, 歌词行号, 锚点)]，锚点 = Whisper 给的 (start, end)，
    补出来的行或时间塌掉的行锚点为 None（对齐时放在前后锚点之间的空档里）。
    漏听补齐：相邻两行之间按歌词循环顺序差 k 行，且空档够唱这 k 行，就补进去；块里一行都没听到时，从第 0 行按时长循环填满。"""
    n = len(lines)
    seen = []
    for h in heard:
        li, r = _match(h["text"], lines)
        if r >= 0.5:
            seen.append((h["start"], h["end"], li))
    dur = {}
    for li in range(n):  # 每行大约唱多久
        ds = [e - s for s, e, k in seen if k == li and e - s > 0.4]
        dur[li] = float(np.median(ds)) if ds else 0.4 * len(lines[li])
    out: list[tuple] = []
    for bi, (a, b) in enumerate(blocks):
        mine = [x for x in seen if a - 0.5 <= x[0] < b]
        if not mine:
            k, t, li = 0, a, 0
            while t + 0.8 * dur[li] <= b and k < 200:
                out.append((bi, li, None)); t += dur[li] + 0.2; li = (li + 1) % n; k += 1
            continue
        first_s, _, first_li = mine[0]  # 块开头漏听：空档足够长才倒推补行
        pre, t, li = [], first_s, first_li
        while len(pre) < n:
            li = (li - 1) % n
            if t - a < 1.4 * dur[li] + 0.8:
                break
            pre.insert(0, li); t -= dur[li] + 0.2
        out += [(bi, li, None) for li in pre]
        for (s0, e0, l0), (s1, _, l1) in zip(mine, mine[1:] + [(b, b, None)]):
            ok = e0 - s0 >= 0.45 * dur[l0]  # 时间塌掉（Life is but a dream 0.1s）的不当锚点
            out.append((bi, l0, (s0, e0) if ok else None))
            gap, fill, li = s1 - e0, [], l0
            if l1 is None:  # 块尾：空档足够长才往后补
                while gap >= 1.2 * dur[(li + 1) % n] + 0.3 and len(fill) < n:
                    li = (li + 1) % n; fill.append(li); gap -= dur[li] + 0.2
            else:
                k = (l1 - l0 - 1) % n
                need = sum(dur[(l0 + j) % n] for j in range(1, k + 1)) + 0.2 * k
                if k and gap >= 0.6 * need:
                    fill = [(l0 + j) % n for j in range(1, k + 1)]
            out += [(bi, li, None) for li in fill]
    return out


def _emission(x: np.ndarray):
    import torch
    _, model, _, _ = _bundle()
    with torch.inference_mode():
        em, _ = model(torch.from_numpy(x.astype(np.float32))[None])
    return em[0]


def _align_span(em, f0: int, f1: int, seq: list[tuple[int, str]]) -> list[dict] | None:
    """在发射矩阵的 [f0, f1) 帧里对齐 seq=[(行序号, 显示词)]，返回 [{text,start,end,line,score}]（秒，块内时间）。"""
    _, _, tok, aligner = _bundle()
    keys = [_key(w) for _, w in seq]
    f0, f1 = max(0, f0), min(em.shape[0], f1)
    if f1 - f0 < sum(len(k) for k in keys) + 2:
        return None
    spans = aligner(em[f0:f1], tok(keys))
    return [{"text": text, "start": (f0 + sp[0].start) * FRAME, "end": (f0 + sp[-1].end) * FRAME, "line": li,
             "score": float(np.mean([x.score for x in sp]))} for (li, text), sp in zip(seq, spans)]


def _align_block(x: np.ndarray, t0: float, items: list[tuple[int, list[str], tuple | None]]) -> list[dict]:
    """一块人声：items = [(行序号, 该行的词, 锚点(块外绝对秒) 或 None)]。
    有锚点的行在 [锚点 ± 0.3s]（不越过邻行）里单独对齐；连续无锚点的行合起来放在前后锚点之间的空档里对齐。
    某段对不上（帧数不够）时按时长均分兜底。"""
    em = _emission(x)
    T = em.shape[0] * FRAME
    fr = lambda t: int(round((t - t0) / FRAME))
    groups: list[tuple[list, tuple | None]] = []  # [(行们, 锚点)]
    for it in items:
        if it[2] is not None or not groups or groups[-1][1] is not None:
            groups.append(([it], it[2]))
        else:
            groups[-1][0].append(it)
    # 每组的时间窗
    wins = []
    for gi, (its, anc) in enumerate(groups):
        prev_end = groups[gi - 1][1][1] if gi and groups[gi - 1][1] else None
        next_start = groups[gi + 1][1][0] if gi + 1 < len(groups) and groups[gi + 1][1] else None
        if anc:
            lo = max(anc[0] - 0.3, prev_end if prev_end is not None else t0)
            hi = min(anc[1] + 0.3, next_start if next_start is not None else t0 + T)
        else:
            lo = prev_end if prev_end is not None else t0
            hi = next_start if next_start is not None else t0 + T
        wins.append([lo, hi])
    for gi in range(len(wins)):  # 无锚点组的窗口夹在邻组之间
        if groups[gi][1] is None:
            if gi:
                wins[gi][0] = max(wins[gi][0], wins[gi - 1][1] if groups[gi - 1][1] else wins[gi][0])
    out = []
    for (its, _), (lo, hi) in zip(groups, wins):
        seq = [(occ, w) for occ, ws, _ in its for w in ws]
        got = _align_span(em, fr(lo), fr(hi), seq)
        if got is None:  # 兜底：均分
            step = max(0.05, (hi - lo) / max(1, len(seq)))
            got = [{"text": w, "start": lo - t0 + i * step, "end": lo - t0 + (i + 1) * step, "line": occ, "score": 0.0}
                   for i, (occ, w) in enumerate(seq)]
        for w in got:
            w["start"], w["end"] = round(t0 + w["start"], 3), round(t0 + w["end"], 3)
        out += got
    return out


def align(voc: np.ndarray, lyrics: str, heard: list[dict]) -> dict | None:
    """voc：区间内的人声（16k 单声道）；heard：Whisper 行 [{text,start,end}]（区间内时间）。
    返回 {words, lines, score, blocks} 或 None。"""
    lines = lyric_lines(lyrics)
    blocks = blocks_of(voc)
    if not lines or not blocks:
        return None
    seq_all = sung_sequence(lines, heard, blocks)
    words, occ = [], 0
    for bi, (a, b) in enumerate(blocks):
        items = []
        for bj, li, anc in seq_all:
            if bj == bi:
                items.append((occ, lines[li], anc)); occ += 1
        if items:
            words += _align_block(voc[int(a * SR): int(b * SR)], a, items)
    if not words:
        return None
    score = float(np.mean([w["score"] for w in words]))
    for w, nx in zip(words, words[1:]):  # 保证单调不重叠
        if nx["start"] < w["end"]:
            w["end"] = max(w["start"] + 0.04, nx["start"])
            nx["start"] = max(nx["start"], w["end"])
            nx["end"] = max(nx["end"], nx["start"] + 0.04)
    for w, nx in zip(words, words[1:]):  # 卡拉 OK：词尾接到下一个词
        if 0 < nx["start"] - w["end"] < 0.35:
            w["end"] = nx["start"]
    order = sorted({w["line"] for w in words})
    remap = {li: i for i, li in enumerate(order)}
    out_lines = []
    for li in order:
        ws = [w for w in words if w["line"] == li]
        out_lines.append({"text": " ".join(w["text"] for w in ws), "start": ws[0]["start"], "end": ws[-1]["end"]})
    for w in words:
        w["line"] = remap[w["line"]]
    logger.info(f"[kidsong] 歌词对齐：{len(blocks)} 个人声块，{len(out_lines)} 行，平均置信 {score:.2f}")
    return {"words": [{k: w[k] for k in ("text", "start", "end", "line")} for w in words],
            "lines": out_lines, "score": round(score, 3), "blocks": [[round(a, 2), round(b, 2)] for a, b in blocks]}
