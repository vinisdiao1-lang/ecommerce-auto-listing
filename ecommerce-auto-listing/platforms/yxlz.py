"""优享丽州（yxlz）上架模块 —— 自动上架已实现。

已验证流程（2026-12-08，商品 662246 软毛牙刷4支装）：
在线商城 → 商品管理 → 添加 → ecloud_goods/add 表单（Yii2 风格），
上传产品图 + 填商品字段 + 保存，回读商品列表验证。

执行动作：
- inspect：会话绑定状态
- submit：走 yxlz-listing（复用 Node 侧 src/ego-yxlz-listing.mjs）
"""

from __future__ import annotations

from typing import Any

from core.product_parser import Product
from platforms import PlatformAdapter


class YxlzAdapter(PlatformAdapter):
    platform_id = "yxlz"
    display_name = "优享丽州后台"
    implemented = True
    capabilities = "会话绑定（已验证）；自动上架（已验证，单 SKU 单产品图）"

    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        return self.backend.run_action("inspect", {"platform": "yxlz", **kwargs})

    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        execute = mode in ("draft", "publish")
        payload: dict[str, Any] = {
            "platform": "yxlz",
            "folder": str(product.folder),
            "execute": execute,
        }
        payload.update(self.bindings)
        payload.update(kwargs)

        result = self.backend.run_action("yxlz-listing", payload)
        # 优享丽州保存后即进入「已上架/待审核」，正式上架由平台审核，无需额外发布动作。
        if mode == "publish" and result.get("state") == "listed":
            result["publish"] = {
                "state": "submitted",
                "reason": "优享丽州已保存并提交，待平台审核。",
            }
        return result
