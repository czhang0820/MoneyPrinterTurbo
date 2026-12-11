"""命令行入口。

  python -m extensions.cli make "主题" [--playbook knowledge_card] [--style quote_card] [--lang zh]
  python -m extensions.cli make "主题" --storyboard storage/ext/<id>/storyboard.json   # 跳过写稿，用手改分镜重出
  python -m extensions.cli carousel "主题" [--kind article|gallery] [--size 3:4|9:16] [--video]  # 图文
  python -m extensions.cli check                                                      # 环境自检
"""
from __future__ import annotations

import argparse
import json
import sys


def main(argv=None):
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(prog="extensions.cli")
    sub = ap.add_subparsers(dest="cmd", required=True)
    mk = sub.add_parser("make", help="一句话出片")
    mk.add_argument("topic")
    mk.add_argument("--playbook", help="不填则自动判断")
    mk.add_argument("--style")
    mk.add_argument("--lang", choices=["zh", "en"])
    mk.add_argument("--storyboard")
    mk.add_argument("--task-id")
    mk.add_argument("--landscape", action="store_true", help="横屏 1920x1080")
    mk.add_argument("--quality", default="standard", choices=["draft", "standard", "high"])
    mk.add_argument("--no-qa", action="store_true", help="跳过关键帧自检和成片质检")
    mk.add_argument("--cast", default=None, help="角色组 id（sisbro = 姐弟对话；sisbro:girl / sisbro:boy = 只有姐姐/弟弟出镜讲解）")
    mk.add_argument("--no-publish", action="store_true", help="不整理各平台发布草稿")
    mk.add_argument("--duration", type=int, default=None, help="视频时长（秒）；不填由 AI 按内容判断")
    cr = sub.add_parser("carousel", help="一句话出图文（长文分页 / 图集轮播）")
    cr.add_argument("topic")
    cr.add_argument("--kind", default="article", choices=["article", "gallery"])
    cr.add_argument("--size", default=None, choices=["3:4", "9:16"], help="图集尺寸（长文固定 3:4）")
    cr.add_argument("--playbook")
    cr.add_argument("--style")
    cr.add_argument("--lang", choices=["zh", "en"])
    cr.add_argument("--video", action="store_true", help="再把图文转成视频")
    cr.add_argument("--no-publish", action="store_true")
    sub.add_parser("check", help="检查 ffmpeg / codex / hyperframes / 素材 key")
    a = ap.parse_args(argv)

    if a.cmd == "check":
        from extensions import adapter, settings
        from extensions.visuals.base import available_tools, tool_ready
        out = {"ffmpeg": settings.ffmpeg(), "codex": settings.codex_bin(),
               "hyperframes": settings.hyperframes_bin(), "stock_providers": adapter.stock_providers(),
               "seecode": str(settings.seecode_script() or ""), "anatomy": str(settings.anatomy_dir() or ""),
               "latex": str(settings.latex_dir() or "未启用（math 公式用 matplotlib 排版）"),
               "tools": {t: (tool_ready(t)[0] or tool_ready(t)[1]) for t in available_tools()},
               "casts": list(__import__("extensions.characters.rig", fromlist=["x"]).cast_options())}
        print(json.dumps(out, ensure_ascii=False, indent=2))
        return
    if a.cmd == "carousel":
        from extensions.job import Job
        t = a.topic.strip()
        job = Job.create({"kind": "url", "url": t} if t.startswith(("http://", "https://")) else {"kind": "text", "text": t})
        job.update(output="carousel", carousel_kind=a.kind,
                   carousel_size="3:4" if a.kind == "article" else (a.size or "9:16"),
                   **({"genre": a.playbook} if a.playbook else {}), **({"style": a.style} if a.style else {}),
                   **({"lang": a.lang} if a.lang else {}))
        job.run_steps(["ingest", "classify", "carousel_write", "carousel"] + (["carousel_video"] if a.video else [])
                      + ([] if a.no_publish else ["carousel_publish"]))
        st = job.state
        print(json.dumps({"task_id": job.id, "status": st.get("status"), "error": st.get("error"),
                          "carousel": st.get("carousel")}, ensure_ascii=False, indent=2))
        return
    from extensions import pipeline
    rep = pipeline.run(a.topic, a.playbook, a.style, a.lang, a.storyboard, a.task_id,
                       size=(1920, 1080) if a.landscape else (1080, 1920), quality=a.quality,
                       qa=not a.no_qa, cast=a.cast, publish=not a.no_publish, duration=a.duration)
    print(json.dumps(rep, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
