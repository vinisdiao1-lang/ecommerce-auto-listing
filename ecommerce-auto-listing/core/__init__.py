"""ecommerce-auto-listing 公共工具：配置加载、路径解析、JSON 结果封装。

本模块负责：
- 从环境变量与 YAML 配置文件读取运行配置
- 解析项目根目录（技能包位于项目内，也可独立安装）
- 统一的结果/错误封装，保证 CLI 输出稳定 JSON
"""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, Optional

try:
    import yaml  # type: ignore
except ImportError:  # pragma: no cover - 依赖缺失时降级
    yaml = None

# 技能包根目录（本文件所在目录的上一级）
PACKAGE_ROOT = Path(__file__).resolve().parent.parent

# 工作台项目根目录：优先环境变量 ECOMMERCE_PROJECT_ROOT，否则为技能包上一级
# （技能包作为子目录放入工作台项目时，上一级即项目根）
PROJECT_ROOT = Path(os.environ.get("ECOMMERCE_PROJECT_ROOT", PACKAGE_ROOT.parent)).resolve()


class ConfigError(RuntimeError):
    """配置或环境错误。"""


def _load_yaml(path: Path) -> dict[str, Any]:
    if yaml is None:
        # PyYAML 未安装时降级为空配置（环境变量仍可覆盖）
        return {}
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    except Exception as exc:  # noqa: BLE001
        raise ConfigError(f"无法读取配置文件 {path}：{exc}") from exc
    if not isinstance(data, dict):
        raise ConfigError(f"配置文件 {path} 顶层必须是映射。")
    return data


def load_settings() -> dict[str, Any]:
    """加载 settings.yaml，并用环境变量覆盖关键项。"""
    path = PACKAGE_ROOT / "config" / "settings.yaml"
    settings = _load_yaml(path) if path.exists() else {}
    # 环境变量覆盖（不硬编码本机路径/账号）
    for key, env in (
        ("project_root", "ECOMMERCE_PROJECT_ROOT"),
        ("node_executable", "ECOMMERCE_NODE"),
        ("ego_browser_cli", "EGO_BROWSER_CLI"),
        ("canvasai_cli", "CANVASAI_CLI"),
        ("chrome_executable", "CHROME_EXECUTABLE"),
        ("agent", "ECOMMERCE_AGENT"),
    ):
        if os.environ.get(env):
            settings[key] = os.environ[env]
    return settings


def load_field_mapping() -> dict[str, Any]:
    """加载字段映射配置。"""
    path = PACKAGE_ROOT / "config" / "field_mapping.yaml"
    return _load_yaml(path) if path.exists() else {}


def resolve_project_root() -> Path:
    """解析工作台项目根目录（含 src/agent-cli.mjs 的目录）。"""
    settings = load_settings()
    root = settings.get("project_root") or PROJECT_ROOT
    root = Path(root).expanduser().resolve()
    if not (root / "src" / "agent-cli.mjs").exists():
        raise ConfigError(
            f"未找到工作台执行引擎 {root}/src/agent-cli.mjs，"
            "请设置 ECOMMERCE_PROJECT_ROOT 或 config/settings.yaml 中的 project_root。"
        )
    return root


def ok(data: Any, state: str = "complete", action: str = "", **extra: Any) -> dict[str, Any]:
    """构造成功结果信封。"""
    envelope: dict[str, Any] = {"ok": True, "state": state, "data": data}
    envelope.update(extra)
    if action:
        envelope["action"] = action
    return envelope


def fail(message: str, code: str = "WORKFLOW_ERROR", state: str = "failed") -> dict[str, Any]:
    """构造失败结果信封。"""
    return {
        "ok": False,
        "state": state,
        "error": {"code": code, "message": message},
    }


def emit(result: dict[str, Any]) -> None:
    """输出 JSON 结果（单行，供 CLI 消费）。"""
    print(json.dumps(result, ensure_ascii=False))
