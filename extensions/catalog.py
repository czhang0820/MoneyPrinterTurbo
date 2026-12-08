"""剧本库与风格预设的读取。新增 YAML 文件即自动生效。"""
from __future__ import annotations

from pathlib import Path

import yaml

from extensions import settings


def _load_dir(d: Path) -> dict[str, dict]:
    out = {}
    for f in sorted(d.glob("*.yaml")):
        data = yaml.safe_load(f.read_text(encoding="utf-8")) or {}
        data.setdefault("id", f.stem)
        data["_file"] = str(f)
        out[data["id"]] = data
    return out


def playbooks() -> dict[str, dict]:
    return _load_dir(settings.PLAYBOOK_DIR)


def styles() -> dict[str, dict]:
    return _load_dir(settings.STYLE_DIR)


def playbook(pid: str) -> dict:
    pbs = playbooks()
    if pid not in pbs:
        raise KeyError(f"未知剧本 {pid}，可选：{list(pbs)}")
    return pbs[pid]


def style(sid: str) -> dict:
    sts = styles()
    if sid not in sts:
        raise KeyError(f"未知风格 {sid}，可选：{list(sts)}")
    return sts[sid]


def dump_yaml(d: dict) -> str:
    return yaml.safe_dump({k: v for k, v in d.items() if not k.startswith("_")},
                          allow_unicode=True, sort_keys=False)
