"""快团团（kuaituantuan）上架模块。

复用已验证的快团团商品库 + 团购图文流程：
- ktt-library：女装棉服单 SKU 入独立商品库（已验证）；牙刷颜色+数量（已验证）
- ktt-group：编辑团购图文（富文本编辑器适配，已验证）
"""

from __future__ import annotations

from typing import Any

from core.product_parser import Product
from platforms import PlatformAdapter


class KuaituantuanAdapter(PlatformAdapter):
    platform_id = "kuaituantuan"
    display_name = "快团团"
    implemented = True
    capabilities = "商品库入库（棉衣/牙刷，已验证）；团购图文编辑（已验证）；正式开团需授权"

    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        return self.backend.run_action("inspect", {"platform": "ktt", **kwargs})

    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        execute = mode in ("draft", "publish")
        payload: dict[str, Any] = {
            "platform": "ktt",
            "folder": str(product.folder),
            "execute": execute,
        }
        payload.update(self.bindings)
        payload.update(kwargs)

        result = self.backend.run_action("ktt-library", payload)
        if mode == "publish" and result.get("state") == "library-verified":
            # 商品库入库后，正式开团需额外授权
            result["publish"] = {
                "state": "blocked",
                "reason": "快团团正式开团需业务方单独授权，当前仅入库。",
            }
        return result

    def group(self, product: Product, **kwargs: Any) -> dict[str, Any]:
        """编辑团购图文。"""
        payload: dict[str, Any] = {"platform": "ktt", **kwargs}
        payload.update(self.bindings)
        return self.backend.run_action("ktt-group", payload)
