#!/bin/bash
# 商品上架工作台 · macOS 初始化 / 启动 / 自检入口
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/mac-env.sh"

ACTION="${1:-install}"
if [ "$#" -gt 0 ]; then shift; fi

case "$ACTION" in
  install)
    NODE="$(require_node)"
    mkdir -p "$ROOT/.local"
    if [ ! -f "$ROOT/node_modules/playwright/package.json" ]; then
      echo "缺少 playwright 依赖，正在安装…"
      (cd "$ROOT" && npm ci --ignore-scripts --no-audit --no-fund)
    fi
    python3 - "$ROOT" <<'PY'
import pathlib
import sys

root = pathlib.Path(sys.argv[1])
source = root / 'workbuddy' / 'skills'
target = root / '.workbuddy' / 'skills'
target.mkdir(parents=True, exist_ok=True)

count = 0
for skill in sorted(source.iterdir()):
    if not skill.is_dir():
        continue
    destination = target / skill.name
    for item in skill.rglob('*'):
        relative = item.relative_to(skill)
        output = destination / relative
        if item.is_dir():
            output.mkdir(parents=True, exist_ok=True)
            continue
        output.parent.mkdir(parents=True, exist_ok=True)
        if item.suffix in ('.md', '.json'):
            data = item.read_text(encoding='utf-8')
            data = data.replace('./scripts/ecommerce-local.cmd', './scripts/ecommerce-local.sh')
            data = data.replace('用 PowerShell 调用', '在终端调用')
            if output.exists() and output.read_text(encoding='utf-8') == data:
                continue
            output.write_text(data, encoding='utf-8')
        else:
            data = item.read_bytes()
            if output.exists() and output.read_bytes() == data:
                continue
            output.write_bytes(data)
    count += 1
print(f'项目级技能已安装：{count} 个（{target}）')
PY
    echo "初始化完成。接下来：./scripts/mac-setup.sh bind 绑定店铺；./scripts/mac-setup.sh start 启动工作台。"
    ;;

  start)
    NODE="$(require_node)"
    PORT="${LISTING_PANEL_PORT}"
    if command -v lsof >/dev/null 2>&1 && lsof -nP -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1; then
      echo "端口 $PORT 已被占用，可设置 LISTING_PANEL_PORT 换一个端口。" >&2
      exit 1
    fi
    echo "工作台地址：http://127.0.0.1:$PORT"
    exec "$NODE" "$ROOT/src/dashboard.mjs"
    ;;

  doctor|acceptance|status|material|plan|generate|inspect|draft|ktt-library|ktt-group|task-show|task-resume|task-analyze|draft-readback)
    exec "$ROOT/scripts/ecommerce-local.sh" "$ACTION" "$@"
    ;;

  bind)
    NODE="$(require_node)"
    exec "$NODE" "$ROOT/src/setup-platform.mjs" "$@"
    ;;

  software)
    echo "macOS 上请手动安装：ego(lite) https://lite.ego.app/document/en/docs/windows/quick-start"
    echo "琳琅 AI（AI 创作工作台）请使用 macOS 安装包，并在桌面应用中开启本机 Agent 连接。"
    echo "当前检测：ego-browser=${EGO_BROWSER_CLI:-未找到}，canvasai=${CANVASAI_CLI:-未找到}"
    ;;

  *)
    echo "用法：$0 {install|start|doctor|bind|acceptance|status|software}" >&2
    exit 2
    ;;
esac
