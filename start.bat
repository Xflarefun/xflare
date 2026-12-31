@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title Xflare

echo ============================================
echo   Xflare - X Layer 公平发射台
echo ============================================

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] 未找到 Node.js，请先安装 Node.js 16.13 或更高版本。
  pause
  exit /b 1
)

if not exist "server\node_modules" (
  echo [1/3] 安装后端依赖...
  call npm install --prefix server
  if errorlevel 1 goto :fail
)

if not exist "app\node_modules" (
  echo [2/3] 安装前端依赖...
  call npm install --prefix app
  if errorlevel 1 goto :fail
)

if not exist "app\dist\index.html" goto :build
if /i "%~1"=="--build" goto :build
goto :run

:build
echo [3/3] 构建前端...
call npm run build --prefix app
if errorlevel 1 goto :fail
goto :run

:run
if "%PORT%"=="" set PORT=8787
echo.
echo 启动服务：http://localhost:%PORT%
echo 按 Ctrl+C 停止。环境变量与 AI Key 读取自 .env（见 .env.example）。
echo.
start "" "http://localhost:%PORT%"
node server\server.js
goto :eof

:fail
echo.
echo [ERROR] 启动失败，请检查上方日志。
pause
exit /b 1
