#!/usr/bin/env python3
"""环境检查脚本：检查运行 ecommerce-auto-listing 所需依赖。"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

PACKAGE_ROOT = Path(__file__).resolve().parent.parent


def check(command: str, *args: str) -> str | None:
    """返回命令版本，找不到返回 None。"""
    path = shutil.which(command)
    if not path:
        return None
    try:
        result = subprocess.run([command, *args], capture_output=True, text=True, timeout=15)
        return (result.stdout or result.stderr or "ok").strip().splitlines()[0][:80]
    except Exception:  # noqa: BLE001
        return "unknown"


def main() -> int:
    checks: dict[str, dict[str, str | None]] = {}

    checks["python"] = {"version": sys.version.split()[0], "ok": ">=3.9" if sys.version_info >= (3, 9) else "too old"}

    node = check("node", "--version")
    checks["node"] = {"version": node, "note": "需要 Node 22+（提供 node:sqlite）"}

    checks["ego_browser"] = {"version": check("ego-browser", "--version")}
    checks["canvasai"] = {"version": check("canvasai", "version")}
    checks["chrome"] = {"version": check("google-chrome", "--version") or check("Google Chrome")}

    # 检查工作台执行引擎
    engine = PACKAGE_ROOT.parent / "src" / "agent-cli.mjs"
    checks["workbench_engine"] = {
        "version": str(engine) if engine.exists() else None,
        "note": "若缺失，设置 ECOMMERCE_PROJECT_ROOT 指向含 src/agent-cli.mjs 的目录",
    }

    # PyYAML
    try:
        import yaml  # noqa: F401

        checks["pyyaml"] = {"version": "installed"}
    except ImportError:
        checks["pyyaml"] = {"version": None, "note": "pip install -r requirements.txt"}

    print(json.dumps(checks, ensure_ascii=False, indent=2))

    # 关键依赖缺失则非零退出
    critical_missing = [
        name for name, info in checks.items() if info.get("version") in (None, "too old")
    ]
    if "python" in critical_missing or "node" in critical_missing:
        print("关键依赖缺失，请先安装。", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
