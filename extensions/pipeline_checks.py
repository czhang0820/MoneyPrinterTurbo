"""成片规格检查（分辨率、音轨、时长、编码）。阶段 5 的 QA 报告会复用。"""
from __future__ import annotations

import json
import subprocess
from pathlib import Path

from extensions import settings


def probe(mp4: Path) -> dict:
    out = subprocess.run([settings.ffprobe(), "-v", "error", "-show_entries",
                          "stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate:format=duration,size",
                          "-of", "json", str(mp4)], capture_output=True, text=True)
    return json.loads(out.stdout)


def spec_check(mp4: Path, expect_w: int, expect_h: int, expect_dur: float) -> dict:
    info = probe(mp4)
    v = next((s for s in info["streams"] if s["codec_type"] == "video"), {})
    a = next((s for s in info["streams"] if s["codec_type"] == "audio"), {})
    dur = float(info["format"]["duration"])
    checks = {
        "resolution_ok": (v.get("width"), v.get("height")) == (expect_w, expect_h),
        "has_audio": bool(a),
        "duration_ok": abs(dur - expect_dur) < 0.5,
        "codec": v.get("codec_name"), "fps": v.get("r_frame_rate"),
        "width": v.get("width"), "height": v.get("height"), "duration": round(dur, 2),
        "size_mb": round(int(info["format"].get("size", 0)) / 1e6, 1),
    }
    checks["pass"] = checks["resolution_ok"] and checks["has_audio"] and checks["duration_ok"]
    return checks
