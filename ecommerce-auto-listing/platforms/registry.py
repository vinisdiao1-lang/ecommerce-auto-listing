"""平台注册表。"""

from __future__ import annotations

from typing import Any

from core.browser import BrowserBackend
from platforms import PlatformAdapter
from platforms.douyin import DouyinAdapter
from platforms.jushuitan import JushuitanAdapter
from platforms.kuaituantuan import KuaituantuanAdapter
from platforms.yxlz import YxlzAdapter

_PLATFORMS: dict[str, type[PlatformAdapter]] = {
    "douyin": DouyinAdapter,
    "doudian": DouyinAdapter,
    "kuaituantuan": KuaituantuanAdapter,
    "ktt": KuaituantuanAdapter,
    "jushuitan": JushuitanAdapter,
    "yxlz": YxlzAdapter,
}


def list_platforms() -> list[dict[str, Any]]:
    """列出所有平台及其实现状态。"""
    result: list[dict[str, Any]] = []
    seen: set[str] = set()
    for key, cls in _PLATFORMS.items():
        if cls.platform_id in seen:
            continue
        seen.add(cls.platform_id)
        result.append(
            {
                "id": cls.platform_id,
                "name": cls.display_name,
                "implemented": cls.implemented,
                "capabilities": cls.capabilities,
            }
        )
    return result


def get_platform(platform: str, backend: BrowserBackend, bindings: dict[str, Any] | None = None) -> PlatformAdapter:
    """获取平台适配器实例。"""
    key = platform.lower()
    cls = _PLATFORMS.get(key)
    if cls is None:
        raise KeyError(f"未知平台：{platform}（可选：{', '.join(sorted(set(c.platform_id for c in _PLATFORMS.values())))}）")
    return cls(backend, bindings)
