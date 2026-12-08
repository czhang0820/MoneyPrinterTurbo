@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

rem ---- ffmpeg 只加到本进程 PATH，不改系统设置 ----
set "FFMPEG_DIR=C:\Program Files\ffmpeg-n7.1-latest-win64-gpl-7.1\bin"
if exist ".env" for /f "usebackq tokens=1,* delims==" %%a in (".env") do (
  if /i "%%a"=="FFMPEG_DIR" if not "%%b"=="" set "FFMPEG_DIR=%%b"
)
set "PATH=%FFMPEG_DIR%;%PATH%"
set "PYTHONIOENCODING=utf-8"
set "HF_HUB_DISABLE_SYMLINKS_WARNING=1"

if not exist ".venv\Scripts\python.exe" (
  echo [错误] 没有找到 .venv，请先按 README 安装依赖。
  pause
  exit /b 1
)
if not exist "renderers\hyperframes\node_modules\.bin\hyperframes.cmd" (
  echo [提示] 正在安装 HyperFrames 渲染器依赖...
  pushd renderers\hyperframes
  call npm install
  popd
)

if not exist "vendor\seecode\skills\seecode\scripts\seecode.mjs" echo [提示] 未安装 SeeCode：diagram 镜头会降级为动态卡片（安装见 README-director.md）
if not exist "vendor\anatomy\SKILL.md" echo [提示] 未安装 Anatomy：machine 镜头会降级（安装见 README-director.md）

set "PORT=8510"
if not "%MPT_EXT_PORT%"=="" set "PORT=%MPT_EXT_PORT%"
echo 启动智能导演界面： http://127.0.0.1:%PORT%
start "" "http://127.0.0.1:%PORT%"
".venv\Scripts\python.exe" -m streamlit run extensions\ui\app.py --server.port %PORT% --server.address 127.0.0.1 --browser.gatherUsageStats false --server.headless true
endlocal
