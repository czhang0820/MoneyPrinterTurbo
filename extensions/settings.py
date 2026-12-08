"""全局路径与环境设置。

读取顺序：进程环境变量 > 项目根目录 .env > 自动探测。
不在这里放任何密钥；密钥只放 .env 或 config.toml（均已被 .gitignore 忽略）。
"""
from __future__ import annotations

import glob
import os
import shutil
from functools import lru_cache
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
EXT_DIR = ROOT / "extensions"
STORAGE = ROOT / "storage" / "ext"
RENDERER_DIR = ROOT / "renderers" / "hyperframes"
PLAYBOOK_DIR = EXT_DIR / "playbooks"
STYLE_DIR = EXT_DIR / "styles"
LIBRARY_DIR = EXT_DIR / "library"
PROMPT_DIR = EXT_DIR / "director" / "prompts"
SCHEMA_DIR = EXT_DIR / "director" / "schemas"

DEFAULT_FFMPEG_DIRS = [
    r"C:\Program Files\ffmpeg-n7.1-latest-win64-gpl-7.1\bin",
]


def _load_dotenv() -> None:
    env_file = ROOT / ".env"
    if not env_file.exists():
        return
    for line in env_file.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_dotenv()


def env(key: str, default: str = "") -> str:
    return os.environ.get(key, default)


def set_env(key: str, value: str) -> None:
    """写回 .env（保留其他行和注释）并立即在本进程生效；界面「系统设置」用。"""
    env_file = ROOT / ".env"
    lines = env_file.read_text(encoding="utf-8").splitlines() if env_file.exists() else []
    out, done = [], False
    for line in lines:
        if line.split("=", 1)[0].strip() == key and not line.lstrip().startswith("#"):
            out.append(f"{key}={value}")
            done = True
        else:
            out.append(line)
    if not done:
        out.append(f"{key}={value}")
    env_file.write_text("\n".join(out) + "\n", encoding="utf-8")
    os.environ[key] = value


@lru_cache(maxsize=1)
def ffmpeg_dir() -> str:
    """返回 ffmpeg 所在目录，并确保它在当前进程 PATH 中（不改系统 PATH）。"""
    cand = env("FFMPEG_DIR")
    found = ""
    if cand and Path(cand, "ffmpeg.exe").exists():
        found = cand
    elif shutil.which("ffmpeg"):
        found = str(Path(shutil.which("ffmpeg")).parent)
    else:
        for d in DEFAULT_FFMPEG_DIRS:
            if Path(d, "ffmpeg.exe").exists():
                found = d
                break
    if not found:
        raise RuntimeError("找不到 ffmpeg：请在 .env 中设置 FFMPEG_DIR")
    if found.lower() not in os.environ.get("PATH", "").lower():
        os.environ["PATH"] = found + os.pathsep + os.environ.get("PATH", "")
    return found


def ffmpeg() -> str:
    return str(Path(ffmpeg_dir(), "ffmpeg.exe"))


def ffprobe() -> str:
    return str(Path(ffmpeg_dir(), "ffprobe.exe"))


@lru_cache(maxsize=1)
def codex_bin() -> str:
    """定位可用的 Codex CLI。

    优先 .env 的 CODEX_BIN；否则取 Codex 桌面版（WindowsApps）自带的最新 codex.exe；
    注意 AppData\\Local\\OpenAI\\Codex\\bin\\codex.exe 是旧版，读不了新版 config.toml，不使用。
    """
    cand = env("CODEX_BIN")
    if cand and Path(cand).exists():
        return cand
    pattern = r"C:\Program Files\WindowsApps\OpenAI.Codex_*\app\resources\codex.exe"
    hits = glob.glob(pattern)
    if hits:
        def ver(p: str):
            seg = Path(p).parts[3].split("_")[1]  # OpenAI.Codex_26.1201.5006.0_x64__...
            return tuple(int(x) for x in seg.split(".") if x.isdigit())
        return sorted(hits, key=ver)[-1]
    # WindowsApps 目录不可列举，改问 Appx 包的安装位置（桌面版更新后自动跟随）
    try:
        import subprocess
        loc = subprocess.run(
            ["powershell", "-NoProfile", "-Command",
             "(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version | Select-Object -Last 1).InstallLocation"],
            capture_output=True, text=True, timeout=30).stdout.strip()
        if loc and Path(loc, "app", "resources", "codex.exe").exists():
            return str(Path(loc, "app", "resources", "codex.exe"))
    except Exception:
        pass
    which = shutil.which("codex")
    if which:
        return which
    raise RuntimeError("找不到 Codex CLI：请在 .env 中设置 CODEX_BIN")


@lru_cache(maxsize=1)
def chrome_bin() -> str:
    """Playwright 用的 Chrome：优先 .env 的 CHROME_BIN，其次复用 HyperFrames 下载的 chrome-headless-shell。"""
    cand = env("CHROME_BIN")
    if cand and Path(cand).exists():
        return cand
    hits = sorted(glob.glob(str(Path.home() / ".cache" / "hyperframes" / "chrome" / "chrome-headless-shell" /
                                "*" / "chrome-headless-shell-win64" / "chrome-headless-shell.exe")))
    if hits:
        return hits[-1]
    for p in (r"C:\Program Files\Google\Chrome\Application\chrome.exe",
              r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"):
        if Path(p).exists():
            return p
    raise RuntimeError("找不到 Chrome：先运行一次 HyperFrames 渲染，或在 .env 设置 CHROME_BIN")


def hyperframes_bin() -> str:
    p = RENDERER_DIR / "node_modules" / ".bin" / "hyperframes.cmd"
    if not p.exists():
        raise RuntimeError("HyperFrames 未安装：在 renderers/hyperframes 下运行 npm install")
    return str(p)


def task_dir(task_id: str) -> Path:
    d = STORAGE / task_id
    d.mkdir(parents=True, exist_ok=True)
    return d


def seecode_script() -> Path | None:
    """SeeCode CLI（MIT，https://github.com/Aryanutkarsh/seecode）：.env 的 SEECODE_DIR 或 vendor/seecode。"""
    base = Path(env("SEECODE_DIR") or ROOT / "vendor" / "seecode")
    for p in (base / "skills" / "seecode" / "scripts" / "seecode.mjs", base / "scripts" / "seecode.mjs"):
        if p.exists():
            return p
    return None


def anatomy_dir() -> Path | None:
    """Anatomy 技能（MIT，https://github.com/wheresryan22/anatomy）：.env 的 ANATOMY_DIR 或 vendor/anatomy。"""
    base = Path(env("ANATOMY_DIR") or ROOT / "vendor" / "anatomy")
    return base if (base / "SKILL.md").exists() and (base / "kit").exists() else None


def latex_dir() -> Path | None:
    """LaTeX（给 Manim 排公式）：.env 的 LATEX_DIR 或 vendor/TinyTeX/bin/windows；需要 latex 与 dvisvgm，
    且装了 Manim 默认模板要用的 standalone 宏包（tlmgr install 之后才有）。"""
    base = Path(env("LATEX_DIR") or ROOT / "vendor" / "TinyTeX" / "bin" / "windows")
    if not ((base / "latex.exe").exists() and (base / "dvisvgm.exe").exists()):
        return None
    texmf = base.parents[1] / "texmf-dist" / "tex" / "latex"
    if texmf.exists() and not (texmf / "standalone").exists():
        return None
    return base
