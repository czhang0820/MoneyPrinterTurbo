"""儿歌动画段落：scene.js（大模型写）+ kidkit.js → HyperFrames 工程 → 预检（脚本错误 / 布局问题，截图）→ 渲染。"""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path

from extensions import settings

KIT = settings.ROOT / "renderers" / "hyperframes" / "kids_kit" / "kidkit.js"
_BANNED = re.compile(r"Math\.random|Date\.now|new Date|performance\.now|setTimeout|setInterval|requestAnimationFrame|fetch\(|import\s")


def kit_hash() -> str:
    """kidkit 及扩展文件的内容哈希（变了就用旧脚本重渲）。"""
    import hashlib
    h = hashlib.md5()
    kit = Path(KIT).parent
    files = sorted(kit.glob("*.js")) + sorted(f for f in (kit / "rig").rglob("*") if f.is_file())
    for f in files:
        h.update(f.relative_to(kit).as_posix().encode()); h.update(f.read_bytes())
    return h.hexdigest()[:10]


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
        shutil.copytree(rig, proj / "rig", dirs_exist_ok=True)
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
