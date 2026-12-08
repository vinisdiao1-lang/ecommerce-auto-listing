"""抖店（doudian）上架模块。

复用已验证的抖店草稿流程（src/ego-create-draft.mjs + agent-cli draft 动作）。
已验证能力：单 SKU 服装 → 女装 → 棉衣 类目自动保存草稿。
其它类目（如牙刷标品）尚未通过自动流程验证，按「未实现/待验证」处理。
"""

from __future__ import annotations

from typing import Any

from core.product_parser import Product
from platforms import PlatformAdapter


class DouyinAdapter(PlatformAdapter):
    platform_id = "douyin"
    display_name = "抖店"
    implemented = True
    capabilities = "单 SKU 服装→女装→棉衣 自动保存草稿（已验证）；其它类目待验证"

    # Node 引擎内部使用 "doudian" 作为平台标识
    _engine_id = "doudian"

    def inspect(self, **kwargs: Any) -> dict[str, Any]:
        return self.backend.run_action("inspect", {"platform": self._engine_id, **kwargs})

    def submit(self, product: Product, mode: str, **kwargs: Any) -> dict[str, Any]:
        execute = mode in ("draft", "publish")
        payload: dict[str, Any] = {
            "platform": self._engine_id,
            "folder": str(product.folder),
            "execute": execute,
        }
        # 未绑定店铺时，从 bindings 注入 shop/space/page
        payload.update(self.bindings)
        payload.update(kwargs)

        if mode == "dry-run":
            return self.backend.run_action("draft", payload)

        result = self.backend.run_action("draft", payload)
        # 正式发布需要额外授权，草稿流程本身停在「待提交」状态
        if mode == "publish":
            result["publish"] = {
                "state": "blocked",
                "reason": "抖店正式发布需业务方单独授权，当前仅保存草稿。",
            }
        return result

    def readback(self, remote_id: str, **kwargs: Any) -> dict[str, Any]:
        return self.backend.run_action(
            "draft-readback", {"platform": self._engine_id, "remoteId": remote_id, **self.bindings, **kwargs}
        )
