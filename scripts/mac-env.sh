#!/bin/bash
# macOS 运行环境：复用本机已安装的 ego-browser、琳琅 AI 与 Node.js。
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export LISTING_ROOT="$ROOT"

export EGO_BROWSER_CLI="${EGO_BROWSER_CLI:-$(command -v ego-browser 2>/dev/null || true)}"
export CANVASAI_CLI="${CANVASAI_CLI:-$(command -v canvasai 2>/dev/null || true)}"
export CHROME_EXECUTABLE="${CHROME_EXECUTABLE:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
# 默认 4318，避免与本机已有工作台实例（4317）冲突。
export LISTING_PANEL_PORT="${LISTING_PANEL_PORT:-4318}"

find_node() {
  local candidate="${ECOMMERCE_NODE:-$(command -v node 2>/dev/null || true)}"
  [ -n "$candidate" ] || return 1
  printf '%s' "$candidate"
}

require_node() {
  local node major
  node="$(find_node)" || {
    echo "未找到 Node.js，请先安装 Node.js 22 或更高版本。" >&2
    return 1
  }
  major="$("$node" -p 'process.versions.node.split(".")[0]' 2>/dev/null || true)"
  if [ -z "$major" ] || [ "$major" -lt 22 ]; then
    echo "Node.js 版本过低（当前 $major），工作台需要 Node.js 22 或更高版本（提供 node:sqlite）。" >&2
    return 1
  fi
  printf '%s' "$node"
}
