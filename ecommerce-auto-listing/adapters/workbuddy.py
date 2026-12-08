"""WorkBuddy 适配器。

WorkBuddy 通过 skill（.workbuddy/skills）调用。本适配器：
- 探测 WorkBuddy 环境
- 提供 skill 安装说明（见 references/）
- 执行逻辑与 Codex 相同，统一走 Node 引擎
"""

from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Any

from core import resolve_project_root


class WorkBuddyAdapter:
    """WorkBuddy 宿主适配器。"""

    name = "workbuddy"

    def __init__(self, project_root: Path | None = None) -> None:
        self.project_root = project_root or resolve_project_root()

    def detect(self) -> dict[str, Any]:
        """探测 WorkBuddy 环境。"""
        return {
            "workbuddy_skills_dir": str(Path.home() / ".workbuddy" / "skills"),
            "workbuddy_app": os.environ.get("WORKBUDDY_APP") or "/Applications/WorkBuddy.app",
        }

    def run(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        from core.browser import NodeEngineBackend

        backend = NodeEngineBackend(self.project_root)
        return backend.run_action(action, payload)
