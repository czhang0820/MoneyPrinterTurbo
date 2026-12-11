"""儿歌动画段落：scene.js（大模型写）+ kidkit.js → HyperFrames 工程 → 预检（脚本错误 / 布局问题，截图）→ 渲染。"""
from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

from extensions import settings

KIT = settings.ROOT / "renderers" / "hyperframes" / "kids_kit" / "kidkit.js"
_BANNED = re.compile(r"Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval|requestAnimationFrame|fetch\(|import\s")


_HASH_CACHE: dict = {}


def kit_hash() -> str:
    """kidkit 及扩展文件的内容哈希（变了就用旧脚本重渲）。
    rig/ 有四千多张图（约 200 MB）：文件的 (路径, 大小, 修改时间) 都没变时直接用上次算好的内容哈希。"""
    import hashlib
    kit = Path(KIT).parent
    files = sorted(kit.glob("*.js")) + sorted(f for f in (kit / "rig").rglob("*") if f.is_file())
    sig = tuple((f.relative_to(kit).as_posix(), st.st_size, st.st_mtime_ns) for f in files for st in [f.stat()])
    if sig in _HASH_CACHE:
        return _HASH_CACHE[sig]
    h = hashlib.md5()
    for f in files:
        h.update(f.relative_to(kit).as_posix().encode()); h.update(f.read_bytes())
    _HASH_CACHE.clear()
    _HASH_CACHE[sig] = h.hexdigest()[:10]
    return _HASH_CACHE[sig]


def _link_rig(rig: Path, dst: Path) -> None:
    """工程里的 rig/ 用硬链接指向工具包的同一份角色图（同盘不占额外空间、约 1 秒），不再每段复制约 200 MB。
    HyperFrames 的文件服务不跟随目录联接，所以逐个文件硬链接；跨盘等失败时退回复制该文件。"""
    if dst.is_junction() or dst.is_symlink():
        os.rmdir(dst)  # 只移除联接本身，不动工具包里的图
    rig = rig.resolve()
    for src in rig.rglob("*"):
        if not src.is_file():
            continue
        out = dst / src.relative_to(rig)
        if out.exists():
            a, b = out.stat(), src.stat()
            if (a.st_ino == b.st_ino and a.st_dev == b.st_dev) or (a.st_size == b.st_size and a.st_mtime_ns == b.st_mtime_ns):
                continue
            out.unlink()  # 工程里的旧副本（工具包更新过）
        out.parent.mkdir(parents=True, exist_ok=True)
        try:
            os.link(src, out)
        except OSError:
            shutil.copy2(src, out)


def section_song(song: dict, start: float, end: float) -> dict:
    """把整首歌的节拍 / 包络 / 歌词切到本段（时间改为本段本地时间）。"""
    fps = song["env_fps"]
    return {
        "tempo": song["tempo"],
        "beats": [round(b - start, 3) for b in song["beats"] if start - 1 <= b <= end + 1],
        "env_fps": fps, "env": song["env"][int(start * fps): int(end * fps) + 2],
        "words": [{"text": w["text"], "start": round(w["start"] - start, 3), "end": round(w["end"] - start, 3)}
                  for w in song["words"] if w["end"] > start and w["start"] < end],
        "lines": [{"text": l["text"], "start": round(l["start"] - start, 3), "end": round(l["end"] - start, 3)}
                  for l in song["lines"] if l["end"] > start and l["start"] < end],
    }


def check_code(code: str) -> None:
    body = re.sub(r"//.*|/\*[\s\S]*?\*/", "", code)
    m = _BANNED.search(body)
    if m:
        raise RuntimeError(f"脚本里有不允许的写法：{m.group(0)}（必须是 t 的纯函数，不能 import）")
    if "export default" not in body:
        raise RuntimeError("脚本必须 export default function build(K)")


def project(proj: Path, code: str, song_part: dict, cast: dict, palette: dict, duration: float,
            W: int = 1080, H: int = 1920, cap_top: int | None = None) -> Path:
    from renderers.hyperframes import hf
    proj = Path(proj)
    hf._project(proj)
    for f in Path(KIT).parent.glob("*.js"):  # kidkit.js + 扩展角色（people / animals_more / friends）
        shutil.copy2(f, proj / ("kidkit.js" if f == Path(KIT) else f.name))
    rig = Path(KIT).parent / "rig"  # 位图分件角色（rigkid.js 用）
    if rig.is_dir():
        _link_rig(rig, proj / "rig")
    (proj / "scene.js").write_text(code, encoding="utf-8")
    page = hf._env.get_template("kids.html.j2").render(
        W=W, H=H, D=round(duration, 3), FPS=30, bg=palette.get("bg", "#bfe9ff"),
        palette_json=json.dumps(palette, ensure_ascii=False), song_json=json.dumps(song_part, ensure_ascii=False),
        cast_json=json.dumps(cast, ensure_ascii=False), cap_top=cap_top or int(H * 0.78))
    (proj / "index.html").write_text(page, encoding="utf-8")
    return proj


def preflight(proj: Path, duration: float, W: int = 1080, H: int = 1920, shots: Path | None = None) -> list[str]:
    from extensions.visuals.scene3d import preflight as _pf
    return _pf(proj, duration, W, H, shots=shots, api="__kk",
               shot_times=[duration * 0.15, duration * 0.5, duration * 0.85])
