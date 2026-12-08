"""作品库：所有出过片 / 出过图文的任务（封面、时长、风格、质检、发布草稿），一键打开到所处阶段；下方是全部任务表。"""
from __future__ import annotations

import json
from pathlib import Path

import streamlit as st

from extensions import catalog, settings
from extensions.job import Job, is_running

from extensions.studio import stages as _stages  # noqa: E402
from extensions.ui.common import css, open_task  # noqa: E402

css()
st.title("🎞️ 作品库")
UI = Path(__file__).resolve().parent
PBS, STS = catalog.playbooks(), catalog.styles()
SOURCE = {"radar": "📡 雷达", "batch": "🗂️ 批量"}


def _rj(p: Path) -> dict:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return {}


def _cover(d: Path) -> Path | None:
    for p in [d / "publish" / "covers" / "douyin_9x16.png", d / "publish" / "covers" / "tiktok_9x16.png",
              *sorted((d / "publish" / "covers").glob("*_9x16.png")), *sorted((d / "publish" / "covers").glob("*.png")),
              d / "cover.png"]:
        if p.exists():
            return p
    return None


@st.cache_data(ttl=10)
def _jobs(limit: int) -> list[dict]:
    out = []
    for j in Job.list(limit):
        d = settings.task_dir(j["task_id"])
        rep = _rj(d / "report.json")
        final = j.get("final")
        car = j.get("carousel") or {}
        pages = [p for p in car.get("files") or [] if Path(p).exists()]
        final = final if final and Path(final).exists() else None
        out.append({**j, "_dir": str(d), "_rep": rep, "_final": final, "_pages": pages,
                    "_cover": str((_cover(d) if final else None) or (pages[0] if pages else "") or _cover(d) or "")})
    return out


def _open(tid: str) -> None:
    open_task(tid)


limit = st.sidebar.number_input("最多读取任务数", 20, 1000, 200, 20)
jobs = _jobs(int(limit))
done = [j for j in jobs if j["_final"] or j["_pages"]]

f = st.columns([2, 1, 1, 1, 1, 1])
kind_f = f[5].selectbox("类型", ["", "video", "carousel"], format_func={"": "全部", "video": "🎬 视频", "carousel": "🖼️ 图文"}.get)
q = f[0].text_input("搜索标题 / 主题 / 任务号", "")
genres = sorted({j.get("genre") for j in done if j.get("genre")})
g = f[1].selectbox("剧本", [""] + genres, format_func=lambda i: "全部" if not i else PBS.get(i, {}).get("name", i))
styles = sorted({j.get("style") for j in done if j.get("style")})
s = f[2].selectbox("风格", [""] + styles, format_func=lambda i: "全部" if not i else STS.get(i, {}).get("name", i))
qa_f = f[3].selectbox("质检", ["", "pass", "fail", "none"],
                      format_func={"": "全部", "pass": "通过", "fail": "未通过", "none": "未质检"}.get)
cols_n = f[4].selectbox("每行", [3, 4, 5, 6], index=1)


def _keep(j: dict) -> bool:
    text = f"{j.get('title', '')} {j.get('topic', '')} {j['task_id']}"
    if q and q.lower() not in text.lower():
        return False
    if g and j.get("genre") != g:
        return False
    if s and j.get("style") != s:
        return False
    qa = j["_rep"].get("qa")
    if qa_f == "pass" and not (qa and qa.get("pass")):
        return False
    if qa_f == "fail" and not (qa and not qa.get("pass")):
        return False
    if qa_f == "none" and qa:
        return False
    if kind_f == "video" and not j["_final"]:
        return False
    if kind_f == "carousel" and not j["_pages"]:
        return False
    return True


shown = [j for j in done if _keep(j)]
st.caption(f"共 {len(done)} 条作品，显示 {len(shown)} 条 · 任务目录 {settings.STORAGE}")

for row in range(0, len(shown), cols_n):
    cols = st.columns(cols_n)
    for c, j in zip(cols, shown[row:row + cols_n]):
        with c.container(border=True):
            rep, tid = j["_rep"], j["task_id"]
            if j["_cover"]:
                st.image(j["_cover"], width="stretch")
            st.markdown(f"**{j.get('title') or j.get('topic') or tid}**")
            dur = (rep.get("duration") or j.get("duration")) if j["_final"] else None
            car = j.get("carousel") or {}
            meta = [f"{dur:.0f}s" if dur else "", f"🖼️ {len(j['_pages'])} 页" if j["_pages"] else "",
                    PBS.get(j.get("genre"), {}).get("name", j.get("genre") or ""),
                    STS.get(j.get("style"), {}).get("name", j.get("style") or ""),
                    SOURCE.get(j.get("source"), "")]
            st.caption(" · ".join(m for m in meta if m))
            qa = rep.get("qa")
            badges = []
            if qa:
                badges.append(("✅ 质检通过" if qa.get("pass") else "⚠️ 质检未过")
                              + (f" {qa['score']}" if qa.get("score") is not None else ""))
            if (rep.get("spec") or {}).get("pass") is False:
                badges.append("⚠️ 规格")
            if j.get("publish"):
                badges.append(f"📤 草稿 {len(j['publish'].get('platforms', []))} 平台")
            elif j.get("publish_error"):
                badges.append("📤 草稿失败")
            if j.get("review") == "pending":
                badges.append("🕒 待审核")
            if is_running(tid):
                badges.append("⏳ 运行中")
            st.caption(" ".join(badges) or "—")
            with st.popover("▶️ 预览", width="stretch"):
                if j["_final"]:
                    st.video(j["_final"])
                    st.caption(j["_final"])
                if j["_pages"]:
                    pc = st.columns(3)
                    for k, p in enumerate(j["_pages"]):
                        pc[k % 3].image(p, caption=f"{k + 1}/{len(j['_pages'])}", width="stretch")
                    if car.get("video") and Path(car["video"]).exists():
                        st.video(car["video"])
            b1, b2 = st.columns(2)
            if b1.button("打开", key=f"op_{tid}", width="stretch"):
                _open(tid)
            if j["_final"]:
                b2.download_button("下载", data=lambda p=j["_final"]: Path(p).read_bytes(), file_name=f"{tid}.mp4",
                                   mime="video/mp4", key=f"dlb_{tid}", width="stretch", on_click="ignore")
            elif car.get("zip") and Path(car["zip"]).exists():
                b2.download_button("下载 zip", data=lambda p=car["zip"]: Path(p).read_bytes(), file_name=Path(car["zip"]).name,
                                   mime="application/zip", key=f"dlz_{tid}", width="stretch", on_click="ignore")

st.divider()
with st.expander(f"全部任务（{len(jobs)}，含未出片 / 失败 / 进行中）"):
    rows = [{"任务": j["task_id"], "标题": j.get("title") or j.get("topic") or "", "阶段": _stages.NAMES[_stages.stage_of(j)], "状态": j.get("status", ""),
             "步骤": j.get("step", ""), "剧本": j.get("genre", ""), "风格": j.get("style", ""),
             "来源": j.get("source", ""), "成片": "✅" if j["_final"] else "", "图文": f"{len(j['_pages'])} 页" if j["_pages"] else "", "错误": (j.get("error") or "")[:60]}
            for j in jobs]
    st.dataframe(rows, hide_index=True, width="stretch")
    ids = [j["task_id"] for j in jobs]
    if ids:
        c1, c2 = st.columns([3, 1])
        pick = c1.selectbox("打开任务", ids, label_visibility="collapsed")
        if c2.button("打开作品", width="stretch"):
            _open(pick)
