"""跨 Agent 适配层：将 Codex / WorkBuddy 的宿主差异与通用执行逻辑分离。

设计原则（对齐需求七）：
- 执行引擎独立于 Codex 和 WorkBuddy，统一走 Node 引擎（src/agent-cli.mjs）。
- 本目录提供两个适配器，负责「宿主环境探测、CLI 调用约定、结果归一化」。
- 不硬编码本机用户名、绝对路径、账号密码、Cookie 或 API Key。
"""

from __future__ import annotations

from .codex import CodexAdapter
from .workbuddy import WorkBuddyAdapter

__all__ = ["CodexAdapter", "WorkBuddyAdapter"]
