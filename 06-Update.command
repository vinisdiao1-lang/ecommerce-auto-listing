#!/bin/bash
set -euo pipefail
cd -- "$(dirname -- "$0")"
if [[ -d .git ]] && command -v git >/dev/null 2>&1; then
  echo "正在拉取 GitHub 最新代码（.local 登录态与任务数据不受影响）..."
  git pull --ff-only
fi
bash scripts/mac-setup.sh install
echo "更新完成！原有店铺绑定和任务数据已保留。"
