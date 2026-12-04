#!/usr/bin/env bash
# 传书 · 本地成书工作台（macOS / Linux）
set -e
cd "$(dirname "$0")"

echo "============================================"
echo " Chuanshu local book workbench"
echo " http://127.0.0.1:5180"
echo " Ctrl+C to stop."
echo "============================================"

if ! command -v node >/dev/null 2>&1; then
  echo "[!] 没找到 Node.js，请先装 Node 22.13 或更新版本：https://nodejs.org"
  exit 1
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt 22 ]; then
  echo "[!] Node 版本太旧（当前 $(node -v)），需要 22.13+"
  exit 1
fi

node server.mjs
