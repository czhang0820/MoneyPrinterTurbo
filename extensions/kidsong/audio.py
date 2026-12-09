"""儿歌音频处理：人声/伴奏分离（Demucs，CPU）→ 按歌词找出歌曲所在区间并裁剪 → 去噪去爆音 → 节拍 → 逐词时间 → 人声响度包络。

产物都在 <任务>/kidsong/ 下，song.json 是后续步骤的唯一输入：
{src, region:[s,e], duration, tempo, beats[], env_fps, env[], words[{text,start,end,line}], lines[{text,start,end}],
 files:{mix, vocals, accomp}}
时间全部相对于裁剪后的歌曲开头。
"""
from __future__ import annotations

import difflib
import json
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
from loguru import logger

from extensions import settings

SR = 44100
ENV_FPS = 30


def _ff(*args: str) -> None:
    subprocess.run([settings.ffmpeg(), "-v", "error", "-y", *args], check=True)


def _read(p: Path) -> np.ndarray:
    import soundfile as sf
    x, sr = sf.read(str(p), always_2d=True)
    assert sr == SR, sr
    return x.mean(1)


def separate(src: Path, work: Path) -> tuple[Path, Path]:
    """Demucs 分离出 vocals / no_vocals（有缓存）。"""
    voc, acc = work / "sep_vocals.wav", work / "sep_accomp.wav"
    if voc.exists() and acc.exists():
        return voc, acc
    wav = work / "input.wav"
    _ff("-i", str(src), "-ar", str(SR), "-ac", "2", str(wav))
    out = work / "demucs"
    subprocess.run([sys.executable, "-m", "demucs", "-n", "htdemucs", "--two-stems", "vocals", "-o", str(out), str(wav)],
                   check=True, capture_output=True)
    d = out / "htdemucs" / wav.stem
    (d / "vocals.wav").replace(voc)
    (d / "no_vocals.wav").replace(acc)
    return voc, acc


def _rms_db(x: np.ndarray, hop: float = 0.1) -> np.ndarray:
    n = int(SR * hop)
    m = len(x) // n
    r = np.sqrt((x[: m * n].reshape(m, n) ** 2).mean(1) + 1e-12)
    return 20 * np.log10(r)


def vocal_regions(voc: np.ndarray, thr_db: float = -45, min_gap: float = 1.2) -> list[tuple[float, float]]:
    """有人声的区间（0.1 秒精度），间隔小于 min_gap 的合并。"""
    db = _rms_db(voc)
    on = db > thr_db
    regs, start = [], None
    for i, v in enumerate(on):
        if v and start is None:
            start = i
        if not v and start is not None:
            regs.append([start * 0.1, i * 0.1])
            start = None
    if start is not None:
        regs.append([start * 0.1, len(on) * 0.1])
    out = []
    for r in regs:
        if out and r[0] - out[-1][1] < min_gap:
            out[-1][1] = r[1]
        else:
            out.append(r)
    return [tuple(r) for r in out if r[1] - r[0] > 0.6]


_W = re.compile(r"[a-z']+")


def _norm(w: str) -> str:
    return "".join(_W.findall(w.lower()))


def transcribe(voc_path: Path, regions: list[tuple[float, float]], lyrics: str, work: Path,
               model: str = "small", chunk: float = 12.0) -> list[dict]:
    """按人声区间切成 ≤chunk 秒的小段分别转写（整段转写会跳过轮唱、重叠的部分），返回绝对时间的词。"""
    import soundfile as sf
    from faster_whisper import WhisperModel
    m = WhisperModel(model, device="cpu", compute_type="int8")
    x, sr = sf.read(str(voc_path))
    prompt = re.sub(r"\s+", " ", lyrics).strip()[:400] or None
    words, seg_id = [], 0
    tmp = work / "_chunk.wav"
    for a, b in regions:
        t = a
        while t < b - 0.3:
            e = min(b, t + chunk)
            if b - e < 3:  # 末尾太短就并进来
                e = b
            sf.write(str(tmp), x[int(max(0, t - 0.2) * sr): int((e + 0.2) * sr)], sr)
            segs, _ = m.transcribe(str(tmp), language="en", word_timestamps=True, initial_prompt=prompt,
                                   condition_on_previous_text=False, vad_filter=False, beam_size=5)
            off = max(0, t - 0.2)
            for s in segs:
                seg_id += 1
                for w in s.words or []:
                    if w.word.strip():
                        words.append({"text": w.word.strip(), "start": round(off + w.start, 3),
                                      "end": round(off + w.end, 3), "seg": seg_id, "p": round(w.probability, 3)})
            t = e
    tmp.unlink(missing_ok=True)
    # 小段边界可能重复同一个词：去掉时间重叠的重复词
    words.sort(key=lambda w: w["start"])
    out = []
    for w in words:
        if out and w["start"] < out[-1]["end"] - 0.05 and _norm(w["text"]) == _norm(out[-1]["text"]):
            continue
        out.append(w)
    return out


def match_lyrics(words: list[dict], lyrics: str) -> list[dict]:
    """给每个转写词标上是否属于歌词（lyric=True），并换成歌词里的写法（大小写、标点）。"""
    toks = [t for t in re.findall(r"[A-Za-z']+[,.!?;:]?", lyrics)]
    vocab = {_norm(t): t for t in toks}
    keys = list(vocab)
    # 歌词行首 / 行尾的词：用于把连唱的转写切回歌词行
    lyr_lines = [re.findall(r"[A-Za-z']+", ln) for ln in lyrics.splitlines() if re.search(r"[A-Za-z]", ln)]
    starters = {_norm(l[0]) for l in lyr_lines}
    enders = {_norm(l[-1]) for l in lyr_lines}
    for w in words:
        k = _norm(w["text"])
        if not k:
            w["lyric"] = False
            continue
        if k in vocab:
            best, r = k, 1.0
        else:
            cand = difflib.get_close_matches(k, keys, n=1, cutoff=0.72)
            best, r = (cand[0], 0.8) if cand else (None, 0)
        w["lyric"] = bool(best) if keys else True
        w["starter"], w["ender"] = best in starters, best in enders
        if best:
            punct = re.findall(r"[,.!?;:]+$", w["text"])
            base = re.sub(r"[,.!?;:]+$", "", vocab[best])
            base = base if base == "I" or base.startswith("I'") else base.lower()
            w["text"] = base + (punct[0] if punct else "")
    # 零散的常见词（the / a / your）出现在别的内容里不算歌词：连续 ≥3 个歌词词才算
    i = 0
    while i < len(words):
        if not words[i].get("lyric"):
            i += 1
            continue
        j = i
        while j + 1 < len(words) and words[j + 1].get("lyric"):
            j += 1
        if j - i + 1 < 3:
            for k in range(i, j + 1):
                words[k]["lyric"] = False
        i = j + 1
    return words


def song_region(words: list[dict], regions: list[tuple[float, float]], total: float,
                max_gap: float = 9.0) -> tuple[float, float]:
    """找歌词词最密集的一段连续区间（允许间奏 ≤ max_gap 秒），前后各留一点余量。"""
    lw = [w for w in words if w.get("lyric")]
    if not lw:
        return (regions[0][0] if regions else 0.0), (regions[-1][1] if regions else total)
    blocks, cur = [], [lw[0]]
    for w in lw[1:]:
        gap = w["start"] - cur[-1]["end"]
        talk = any(cur[-1]["end"] <= o["start"] < w["start"] and not o.get("lyric") for o in words)
        if gap > (max_gap if talk else 20.0):  # 中间只有伴奏（间奏）时允许更长
            blocks.append(cur)
            cur = [w]
        else:
            cur.append(w)
    blocks.append(cur)
    best = max(blocks, key=len)
    s, e = best[0]["start"], best[-1]["end"]
    # 结尾：延伸到该段人声结束（轮唱尾句可能没转写出来），但不能碰到下一段非歌词人声
    nxt = [w["start"] for w in words if w["start"] > e and not w.get("lyric")]
    stop = (nxt[0] - 0.6) if nxt else total
    for a, b in regions:
        if a <= e + 0.5 < b or (e < a < stop and a - e < max_gap):
            e = max(e, min(b, stop))
    return float(max(0.0, s - 1.2)), float(min(total, e + 1.0))


def clean(voc: Path, acc: Path, region: tuple[float, float], work: Path) -> dict:
    """裁剪 + 去爆音/底噪 + 淡入淡出，混回一条干净的歌。"""
    s, e = region
    d = e - s
    fade = f"afade=t=in:st=0:d=0.3,afade=t=out:st={max(0, d - 0.8):.2f}:d=0.8"
    out = {"vocals": work / "vocals.wav", "accomp": work / "accomp.wav", "mix": work / "song.wav"}
    _ff("-ss", f"{s:.3f}", "-t", f"{d:.3f}", "-i", str(voc),
        "-af", f"highpass=f=90,adeclick,afftdn=nf=-30:tn=1,{fade}", "-ar", str(SR), str(out["vocals"]))
    _ff("-ss", f"{s:.3f}", "-t", f"{d:.3f}", "-i", str(acc),
        "-af", f"adeclick,afftdn=nf=-35,{fade}", "-ar", str(SR), str(out["accomp"]))
    _ff("-i", str(out["vocals"]), "-i", str(out["accomp"]), "-filter_complex",
        "[0:a]volume=1.0[v];[1:a]volume=0.85[a];[v][a]amix=inputs=2:normalize=0,alimiter=limit=0.95",
        "-ar", str(SR), "-ac", "2", str(out["mix"]))
    return {k: str(v) for k, v in out.items()}


def beats_of(mix: Path) -> tuple[float, list[float]]:
    import librosa
    y, sr = librosa.load(str(mix), sr=22050, mono=True)
    tempo, frames = librosa.beat.beat_track(y=y, sr=sr, units="frames")
    times = librosa.frames_to_time(frames, sr=sr)
    return float(np.atleast_1d(tempo)[0]), [round(float(t), 3) for t in times]


def envelope(voc: Path) -> list[float]:
    """人声响度包络（ENV_FPS 帧/秒，0~1），驱动嘴巴开合。"""
    x = _read(voc)
    n = SR // ENV_FPS
    m = len(x) // n
    r = np.sqrt((x[: m * n].reshape(m, n) ** 2).mean(1))
    db = 20 * np.log10(r + 1e-9)
    hi = np.percentile(db, 95)
    v = np.clip((db - (hi - 30)) / 30, 0, 1)
    v = np.convolve(v, np.ones(3) / 3, mode="same")  # 轻微平滑，嘴巴不抖
    return [round(float(a), 3) for a in v]


def lines_of(words: list[dict]) -> list[dict]:
    """按转写分段 + 句末标点切成歌词行。"""
    lines, cur = [], []
    for w in words:
        turn = (cur and w.get("starter") and cur[-1].get("ender")
                and _norm(w["text"]) != _norm(cur[-1]["text"]))  # 上一行唱完、下一行开头（merrily→Life，dream→Merrily）
        if cur and (w["seg"] != cur[-1]["seg"] or re.search(r"[.!?]$", cur[-1]["text"])
                    or w["start"] - cur[-1]["end"] > 1.0 or turn):
            lines.append(cur)
            cur = []
        cur.append(w)
    if cur:
        lines.append(cur)
    out = []
    for i, ln in enumerate(lines):
        for w in ln:
            w["line"] = i
        ln[0]["text"] = ln[0]["text"][:1].upper() + ln[0]["text"][1:]
        out.append({"text": " ".join(w["text"] for w in ln), "start": float(ln[0]["start"]), "end": float(ln[-1]["end"])})
    return out


def force_align(voc_path: Path, lyrics: str, heard_lines: list[dict]) -> dict | None:
    """有歌词时用 MMS_FA 强制对齐（跟主唱、修 Whisper 漏听 / 时间塌掉）；失败返回 None 保留 Whisper。"""
    if not lyrics.strip():
        return None
    try:
        import librosa
        from extensions.kidsong import align
        x = _read(voc_path)
        x = librosa.resample(x.astype(np.float32), orig_sr=SR, target_sr=align.SR)
        res = align.align(x, lyrics, heard_lines)
        if res and res["score"] >= 0.03:
            return res
        logger.warning(f"[kidsong] 歌词对齐置信太低，保留 Whisper 时间：{res and res['score']}")
    except Exception as e:  # noqa: BLE001
        logger.warning(f"[kidsong] 歌词对齐失败，保留 Whisper 时间：{e}")
    return None


def realign(song_json: Path) -> dict:
    """已处理过的歌重新对齐歌词（不重新分离 / 转写）。"""
    song_json = Path(song_json)
    song = json.loads(song_json.read_text(encoding="utf-8"))
    heard = song.get("asr_lines") or song["lines"]
    res = force_align(Path(song["files"]["vocals"]), song.get("lyrics", ""), heard)
    if res:
        song.setdefault("asr_words", song["words"])
        song.setdefault("asr_lines", song["lines"])
        song.update(words=res["words"], lines=res["lines"], align={k: res[k] for k in ("score", "blocks")})
        song_json.write_text(json.dumps(song, ensure_ascii=False, indent=1), encoding="utf-8")
    return song


def process(src: Path, work: Path, lyrics: str = "", trim: tuple[float, float] | None = None) -> dict:
    """完整处理；trim 给定时用手动区间（秒，原音频时间）。"""
    work = Path(work)
    work.mkdir(parents=True, exist_ok=True)
    logger.info("[kidsong] 分离人声 / 伴奏（Demucs）")
    voc, acc = separate(Path(src), work)
    vx = _read(voc)
    total = len(vx) / SR
    regs = vocal_regions(vx)
    logger.info(f"[kidsong] 人声区间 {regs}")
    words = transcribe(voc, regs, lyrics, work)
    if lyrics.strip():
        words = match_lyrics(words, lyrics)
    else:
        for w in words:
            w["lyric"] = True
    region = tuple(trim) if trim else song_region(words, regs, total)
    logger.info(f"[kidsong] 歌曲区间 {region[0]:.1f}–{region[1]:.1f}s（原音频 {total:.1f}s）")
    files = clean(voc, acc, region, work)
    s0 = region[0]
    kept = [dict(w, start=round(float(w["start"] - s0), 3), end=round(float(w["end"] - s0), 3))
            for w in words if region[0] <= w["start"] < region[1] and w.get("lyric", True)]
    lines = lines_asr = lines_of(kept)
    words_out = [{k: w[k] for k in ("text", "start", "end", "line")} for w in kept]
    aligned = force_align(Path(files["vocals"]), lyrics, lines)
    if aligned:
        words_out, lines = aligned["words"], aligned["lines"]
    tempo, beats = beats_of(Path(files["mix"]))
    song = {"src": str(src), "source_duration": round(total, 2), "region": [round(float(region[0]), 2), round(float(region[1]), 2)],
            "duration": round(region[1] - region[0], 3), "tempo": round(tempo, 1), "beats": beats,
            "env_fps": ENV_FPS, "env": envelope(Path(files["vocals"])),
            "words": words_out, "lines": lines, "align": {k: aligned[k] for k in ("score", "blocks")} if aligned else None,
            "asr_words": [{k: w[k] for k in ("text", "start", "end", "line")} for w in kept], "asr_lines": lines_asr, "all_words": words, "files": files, "lyrics": lyrics}
    (work / "song.json").write_text(json.dumps(song, ensure_ascii=False, indent=1), encoding="utf-8")
    return song
