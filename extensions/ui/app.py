"""扩展界面总入口：streamlit run extensions/ui/app.py

用 st.navigation 同时挂载原版 MoneyPrinterTurbo 界面（webui/Main.py，原文件不改）和新增页面。
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# streamlit 会把本文件所在目录放进 sys.path，这样 `import app` 会误导入本文件（整页再渲染一遍），
# 而不是原项目的 app 包；所以去掉本目录，并把项目根放到最前。
_HERE = str(Path(__file__).resolve().parent)
sys.path[:] = [p for p in sys.path if Path(p or ".").resolve() != Path(_HERE)]
if str(ROOT) in sys.path:
    sys.path.remove(str(ROOT))
sys.path.insert(0, str(ROOT))

import streamlit as st  # noqa: E402

UI = Path(__file__).resolve().parent / "pages"

pages = {
    "智能导演": [
        st.Page(str(UI / "workbench.py"), title="智能工作台", icon="🎬", default=True),
        st.Page(str(UI / "gallery.py"), title="成片库", icon="🎞️"),
        st.Page(str(UI / "radar.py"), title="热点雷达", icon="📡"),
        st.Page(str(UI / "styles_admin.py"), title="风格与剧本", icon="🎨"),
        st.Page(str(UI / "batch.py"), title="批量任务", icon="🗂️"),
        st.Page(str(UI / "system.py"), title="系统设置", icon="⚙️"),
    ],
    "原版": [
        st.Page(str(ROOT / "webui" / "Main.py"), title="MoneyPrinterTurbo 原版", icon="🤖",
                url_path="mpt"),
    ],
}
st.navigation(pages, position="sidebar").run()
