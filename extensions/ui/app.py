"""扩展界面总入口：streamlit run extensions/ui/app.py

用 st.navigation 同时挂载原版 MoneyPrinterTurbo 界面（webui/Main.py，原文件不改）和新增页面。
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
# streamlit 每次运行都会把本文件所在目录插到 sys.path 最前，`import app` 就会误导入本文件（整页再渲染一遍），
# 而不是原项目的 app 包。不能每次都删改 sys.path（后台出片线程同时在 import，列表移位会让它跳过
# site-packages，报 No module named 'toml' / 'pygments'），所以只追加项目根，并直接把原项目的 app 包注册进 sys.modules。
if str(ROOT) not in sys.path:
    sys.path.append(str(ROOT))

from extensions.adapter import ensure_app_package  # noqa: E402

ensure_app_package()

import streamlit as st  # noqa: E402

from extensions.ui.common import PIPELINE, TOOLS, UI  # noqa: E402

pages = {
    "内容流水线": [st.Page(str(UI / f), title=t, icon=i, default=(k == "create")) for k, t, i, f in PIPELINE],
    "全局工具": [st.Page(str(UI / f), title=t, icon=i) for k, t, i, f in TOOLS]
    + [st.Page(str(ROOT / "webui" / "Main.py"), title="MoneyPrinterTurbo 原版", icon="🤖", url_path="mpt")],
}
st.navigation(pages, position="sidebar").run()
