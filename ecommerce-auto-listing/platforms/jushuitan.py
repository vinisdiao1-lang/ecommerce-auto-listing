"""聚水潭（jushuitan）上架模块 —— 待实现。

当前项目尚无已验证的聚水潭写入流程，标记为待实现。
不得将未测试功能描述为可用。
"""

from __future__ import annotations

from typing import Any

from core.product_parser import Product
from platforms import PlatformAdapter


class JushuitanAdapter(PlatformAdapter):
    platform_id = "jushuitan"
    display_name = "聚水潭"
    implemented = False
    capabilities = "待实现：本项目尚无已验证的聚水潭写入流程"

    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        return {
            "state": "blocked",
            "reason": "JUSHUITAN_NOT_IMPLEMENTED",
            "detailMessage": "聚水潭自动化尚未实现。",
        }

    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        return {
            "state": "blocked",
            "reason": "JUSHUITAN_NOT_IMPLEMENTED",
            "detailMessage": "聚水潭上架流程尚未实现。",
        }
