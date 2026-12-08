@echo off
rem 热点雷达定时任务入口：抓取 + 生成待审核草稿（不会自动出片）
chcp 65001 >nul
cd /d "%~dp0.."
if exist ".env" for /f "usebackq tokens=1,* delims==" %%a in (".env") do (
  if /i "%%a"=="FFMPEG_DIR" set "FFMPEG_DIR=%%b"
)
if defined FFMPEG_DIR set "PATH=%FFMPEG_DIR%;%PATH%"
set PYTHONIOENCODING=utf-8
".venv\Scripts\python.exe" -m extensions.radar.cli run %*
