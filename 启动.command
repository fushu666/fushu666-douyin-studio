#!/usr/bin/env bash
# 抖音运营工作台 · macOS / Linux 启动脚本
set -e
cd "$(dirname "$0")"

echo "=========================================="
echo "  Douyin Studio - Local Workbench"
echo "=========================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[X] 未检测到 Node.js，请先安装 Node.js 18+ ：https://nodejs.org"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[1/2] 首次运行，正在安装依赖（1-3 分钟）..."
  npm install --no-audit --no-fund
else
  echo "[1/2] 依赖已就绪"
fi

echo "[2/2] 服务启动中：http://127.0.0.1:8787"
echo "    使用期间请勿关闭此终端，Ctrl+C 停止。"
echo

( sleep 2; command -v open >/dev/null 2>&1 && open http://127.0.0.1:8787 \
  || command -v xdg-open >/dev/null 2>&1 && xdg-open http://127.0.0.1:8787 ) >/dev/null 2>&1 &

node server/index.js
