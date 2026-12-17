"""快团团（kuaituantuan）上架模块。

复用已验证的快团团多品类/多 SKU 商品库 + 小红书风团购图文 + 保存预览回读流程：
- ktt-library：支持任意快团团类目与单/多 SKU 入独立商品库（flexible=True）
- ktt-group：支持小红书风多段图文 blocks 及自动点击「保存预览」并回读「预览中」
- ktt-auto / ktt-batch：端到端单品/批量自动上架（含图片规范化、断点续传、防重复与汇总报告）
"""

from __future__ import annotations

from typing import Any

from core.product_parser import Product
from platforms import PlatformAdapter


class KuaituantuanAdapter(PlatformAdapter):
    platform_id = "kuaituantuan"
    display_name = "快团团"
    implemented = True
    capabilities = "多品类多SKU商品库入库 + 小红书风团购图文 + 保存预览回读（不自动发布）"

    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        return self.backend.run_action("inspect", {"platform": "ktt", **kwargs})

    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        execute = mode in ("draft", "publish")
        payload: dict[str, Any] = {
            "platform": "ktt",
            "folder": str(product.folder),
            "flexible": kwargs.pop("flexible", True),
            "execute": execute,
        }
        payload.update(self.bindings)
        payload.update(kwargs)

        action = "ktt-auto" if kwargs.pop("auto", False) else "ktt-library"
        result = self.backend.run_action(action, payload)
        if mode == "publish" and result.get("state") in ("library-verified", "preview-verified"):
            # 商品库入库/保存预览后，正式开团需额外授权
            result["publish"] = {
                "state": "blocked",
                "reason": "快团团正式开团需业务方单独授权，当前仅入库或保存预览。",
            }
        return result

    def group(self, product: Product, **kwargs: Any) -> dict[str, Any]:
        """编辑团购图文（支持 savePreview=True 保存预览并回读，不自动发布）。"""
        payload: dict[str, Any] = {"platform": "ktt", **kwargs}
        payload.update(self.bindings)
        return self.backend.run_action("ktt-group", payload)

    def auto_batch(self, batch_dir: str, execute: bool = False, save_preview: bool = True, **kwargs: Any) -> dict[str, Any]:
        """批量自动上架（入库 + 图文 + 保存预览回读，断点续传与防重复）。"""
        payload: dict[str, Any] = {
            "platform": "ktt",
            "batchDir": batch_dir,
            "execute": execute,
            "savePreview": save_preview,
        }
        payload.update(self.bindings)
        payload.update(kwargs)
        return self.backend.run_action("ktt-batch", payload)
