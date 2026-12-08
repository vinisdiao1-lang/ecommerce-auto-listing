"""优享丽州（yxlz）上架模块 —— 会话已接入，自动上架待实现。

已通过浏览器验证会话绑定与商品信息页结构，但自动填写/提交流程尚未封装为
独立脚本。当前仅支持 inspect（会话状态）与人工核对。
"""

from __future__ import annotations

from typing import Any

from core.product_parser import Product
from platforms import PlatformAdapter


class YxlzAdapter(PlatformAdapter):
    platform_id = "yxlz"
    display_name = "优享丽州后台"
    implemented = False
    capabilities = "会话绑定已接入（inspect 可用）；自动上架流程待实现"

    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        return self.backend.run_action("inspect", {"platform": "yxlz", **kwargs})

    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        return {
            "state": "blocked",
            "reason": "YXLZ_LISTING_NOT_IMPLEMENTED",
            "detailMessage": "优享丽州自动上架流程尚未实现。",
        }
