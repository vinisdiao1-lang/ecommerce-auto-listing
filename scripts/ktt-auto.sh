#!/bin/bash
set -euo pipefail
root=$(cd -- "$(dirname -- "$0")/.." && pwd)
source "$root/scripts/mac-env.sh" 2>/dev/null || true
exec node "$root/src/ktt-auto-cli.mjs" "$@"
