"""平台适配器基类。

各平台模块相互独立，共用商品数据与通用工具。
每个平台实现：name、inspect、dry_run、draft、publish、readback。
尚未实现的平台标记为待实现，不得将未测试功能描述为可用。
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from core.browser import BrowserBackend
from core.product_parser import Product


class PlatformAdapter(ABC):
    """平台适配器基类。"""

    platform_id: str = "base"
    display_name: str = "基础平台"
    implemented: bool = False
    # 已验证能力描述（仅描述真实可用能力）
    capabilities: str = "待实现"

    def __init__(self, backend: BrowserBackend, bindings: dict[str, Any] | None = None) -> None:
        self.backend = backend
        self.bindings = bindings or {}

    @abstractmethod
    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        """检查平台会话/店铺绑定状态。"""

    @abstractmethod
    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        """提交商品（mode: dry-run / draft / publish）。"""

    def readback(self, remote_id: str, **kwargs: Any) -> dict[str, Any]:
        """回读上架结果。"""
        return {"state": "blocked", "reason": f"{self.display_name} 未实现回读。"}
