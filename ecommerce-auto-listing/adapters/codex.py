"""Codex 适配器。

Codex 支持 Agent Skills（.agents/skills 目录）。本适配器负责：
- 探测 Codex CLI 与 Antigravity 环境
- 将统一的 agent-cli 动作映射为 Codex 可调用的形式
- 提供 .agents 目录下的技能安装说明（见 references/）

执行逻辑本身与 Codex 解耦，通过 Node 引擎完成。
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

from core import resolve_project_root


class CodexAdapter:
    """Codex 宿主适配器。"""

    name = "codex"

    def __init__(self, project_root: Path | None = None) -> None:
        self.project_root = project_root or resolve_project_root()

    def detect(self) -> dict[str, Any]:
        """探测 Codex 环境。"""
        codex_cli = shutil.which("codex")
        antigravity = shutil.which("agy") or (
            "/Applications/Antigravity.app/Contents/MacOS/Antigravity"
            if os.path.exists("/Applications/Antigravity.app/Contents/MacOS/Antigravity")
            else None
        )
        return {
            "codex_cli": codex_cli,
            "antigravity_cli": antigravity,
            "agents_skills_dir": str(Path.home() / ".agents" / "skills"),
        }

    def run(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        """通过 Node 引擎执行（与 WorkBuddy 相同，宿主无关）。"""
        from core.browser import NodeEngineBackend

        backend = NodeEngineBackend(self.project_root)
        return backend.run_action(action, payload)
