#!/usr/bin/env bash
# ecommerce-auto-listing macOS 安装与初始化脚本
set -euo pipefail

SKILL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
echo "技能包目录：${SKILL_DIR}"

# 1. Python 依赖
if command -v python3 >/dev/null 2>&1; then
  echo "安装 Python 依赖…"
  python3 -m pip install --user -r "${SKILL_DIR}/requirements.txt" 2>/dev/null || \
    python3 -m pip install -r "${SKILL_DIR}/requirements.txt"
else
  echo "警告：未找到 python3，请先安装 Python 3.9+。"
fi

# 2. 检查 Node.js
if command -v node >/dev/null 2>&1; then
  echo "Node.js 版本：$(node --version)"
else
  echo "警告：未找到 node，工作台执行引擎需要 Node.js 22+（提供 node:sqlite）。"
fi

# 3. 检查外部 CLI（可选）
for cli in ego-browser canvasai; do
  if command -v "$cli" >/dev/null 2>&1; then
    echo "已找到 ${cli}"
  else
    echo "提示：未找到 ${cli}，可通过环境变量指定路径（见 .env.example）。"
  fi
done

# 4. 初始化项目技能软链/复制（可选：把本技能安装到 WorkBuddy）
if [ -d "${HOME}/.workbuddy/skills" ]; then
  echo "提示：可手动将本目录链接为 ${HOME}/.workbuddy/skills/ecommerce-auto-listing"
fi

echo "安装完成。运行环境检查："
echo "  python3 ${SKILL_DIR}/scripts/check_environment.py"
