"""duo / solo：角色组画面（只在任务选了角色组 job.cast 时可用；台词由镜头的 speaker 决定）。

duo  双人：有姿势库时两人全身并排（各自可选姿势），否则用原合照（上半身）。说话的人对口型、点头，另一个人在听。
solo 单人：说话人全身单独出镜（需要姿势库）。

visual_spec:
  kicker / heading / highlight / note   面板文字（都可省；不写标题时角色占满画面）
  poses: {"girl": "point-right", "boy": "surprised"}   duo 时每个角色的姿势（姿势名见角色组 cast.yaml）
  pose: "surprised"                                     solo 时的姿势
  layout: "photo"                                       duo 强制用原合照
"""
from __future__ import annotations

from pathlib import Path

from extensions.visuals.base import SkipTool, register


def _frame(clip, w, h, spec, style, duration, out_dir, ctx, name):
    from extensions.visuals.diagram import frame_clip
    return frame_clip(str(clip), w, h, "#ffffff", spec or {}, style, duration, out_dir, ctx, name)


@register("duo")
def render(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    cast = ctx.get("cast")
    if not cast:
        raise SkipTool("任务没有选角色组")
    from extensions.characters import rig as chr_rig
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    speaker = ctx.get("speaker") or None
    if chr_rig.has_poses(cast) and (spec or {}).get("layout") != "photo":
        clip, w, h = chr_rig.render_stage(cast, out_dir / "duo_raw.mp4", duration, speaker, ctx.get("words") or [],
                                          poses=(spec or {}).get("poses") or {})
    else:
        clip, w, h = chr_rig.render_duo(cast, out_dir / "duo_raw.mp4", duration, speaker, ctx.get("words") or [])
    return _frame(clip, w, h, spec, style, duration, out_dir, ctx, "duo")


@register("solo")
def render_solo(spec: dict, duration: float, style: dict, out_dir: Path, ctx: dict) -> Path:
    cast = ctx.get("cast")
    if not cast:
        raise SkipTool("任务没有选角色组")
    from extensions.characters import rig as chr_rig
    if not chr_rig.has_poses(cast):
        raise SkipTool("角色组没有姿势库")
    who = ctx.get("speaker") or (spec or {}).get("who")
    if not who:
        raise SkipTool("solo 镜头没有说话人")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    clip, w, h = chr_rig.render_stage(cast, out_dir / "solo_raw.mp4", duration, who, ctx.get("words") or [],
                                      poses={who: (spec or {}).get("pose") or "idle"}, who=[who])
    return _frame(clip, w, h, spec, style, duration, out_dir, ctx, "solo")
