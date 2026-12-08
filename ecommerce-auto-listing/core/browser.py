"""浏览器连接与操作模块（统一抽象接口）。

设计目标：
- 将「已验证有效的浏览器操作方案」抽象为统一接口，降低对特定工具（Codex / Ego Lite / CUA）的依赖。
- 实际浏览器操作逻辑仍复用项目内已验证的 Node 执行引擎（src/agent-cli.mjs 及 ego-* 模块），
  本模块只负责调度与结果解析，不重写已验证的 DOM 定位与点击序列。
- 保留 Ego Lite 作为默认浏览器后端，并提供可替换的适配器位（codex / workbuddy / playwright 兜底）。

接口约定：所有浏览器后端实现 `BrowserBackend` 协议，返回统一 JSON。
"""

from __future__ import annotations

import json
import subprocess
from abc import ABC, abstractmethod
from pathlib import Path
from typing import Any, Optional

from . import ConfigError, resolve_project_root


class BrowserError(RuntimeError):
    """浏览器操作失败。"""


class BrowserBackend(ABC):
    """浏览器后端抽象基类。"""

    name: str = "base"

    @abstractmethod
    def run_action(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        """执行一个动作，返回统一 JSON 结果。

        约定返回结构：
            {"ok": bool, "state": str, "data": {...}, "error": {...}}
        """


class NodeEngineBackend(BrowserBackend):
    """默认后端：调用项目内 Node 执行引擎（src/agent-cli.mjs）。

    这是已验证方案的直接封装，浏览器逻辑不重写。
    """

    name = "node-engine"

    def __init__(self, project_root: Optional[Path] = None, node: Optional[str] = None) -> None:
        self.project_root = project_root or resolve_project_root()
        self.agent_cli = self.project_root / "src" / "agent-cli.mjs"
        self.node = node or "node"
        if not self.agent_cli.exists():
            raise ConfigError(f"未找到执行引擎 {self.agent_cli}")

    def run_action(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        cmd = [self.node, str(self.agent_cli), action, "--agent", "workbuddy"]
        if payload:
            cmd += ["--input", "-"]
        proc = subprocess.run(
            cmd,
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            timeout=180,
            cwd=str(self.project_root),
        )
        stdout = proc.stdout.strip()
        stderr = proc.stderr.strip()
        # 过滤 Node 的 ExperimentalWarning 噪音
        clean_lines = [ln for ln in stdout.splitlines() if not ln.startswith("(node:") and "ExperimentalWarning" not in ln]
        clean_stdout = "\n".join(clean_lines).strip()
        if not clean_stdout:
            raise BrowserError(f"执行引擎无输出。stderr: {stderr[:500]}")
        try:
            result = json.loads(clean_stdout)
        except json.JSONDecodeError as exc:
            raise BrowserError(f"执行引擎返回非 JSON：{clean_stdout[:300]}") from exc
        return result


class EgoLiteBackend(BrowserBackend):
    """Ego Lite 直接后端（占位适配器）。

    保留直接调用 ego-browser 的能力；当前默认走 NodeEngineBackend（其内部已调用 ego）。
    如需绕过 Node 引擎直接驱动 ego，可在此实现。
    """

    name = "ego-lite"

    def run_action(self, action: str, payload: dict[str, Any]) -> dict[str, Any]:
        raise BrowserError("EgoLiteBackend 尚未实现，请使用默认的 node-engine 后端。")


def create_backend(name: Optional[str] = None, **kwargs: Any) -> BrowserBackend:
    """根据名称创建浏览器后端。默认 node-engine。"""
    backend_name = name or "node-engine"
    if backend_name == "node-engine":
        return NodeEngineBackend(**kwargs)
    if backend_name == "ego-lite":
        return EgoLiteBackend()
    raise ConfigError(f"未知浏览器后端：{backend_name}")
