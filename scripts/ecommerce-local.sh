#!/bin/bash
# WorkBuddy / Codex 共用的本地工作台命令入口（macOS 版）。
set -euo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/mac-env.sh"

NODE="$(require_node)"
exec "$NODE" "$ROOT/src/agent-cli.mjs" "$@"
