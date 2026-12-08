"""商品信息校验模块。

发布前检查必填字段、图片、价格、库存及规格信息。
复用已验证的校验规则（对应 Node 侧 intake.mjs / assertSupport / kttLibraryInput）。
"""

from __future__ import annotations

from typing import Any

from .product_parser import Product, ProductError


class ValidationError(RuntimeError):
    """校验失败。"""


def validate_product(product: Product) -> list[str]:
    """返回校验问题列表；空列表表示通过。"""
    issues: list[str] = []

    if not product.spu:
        issues.append("缺少 SPU 编码")
    if not product.title:
        issues.append("缺少商品标题")
    if not product.category_path:
        issues.append("缺少类目")
    if not product.skus:
        issues.append("缺少 SKU")

    for index, sku in enumerate(product.skus):
        label = f"SKU[{index}]"
        if not sku.code:
            issues.append(f"{label} 缺少编码")
        if not sku.specs:
            issues.append(f"{label} 缺少规格")
        try:
            price = float(sku.price)
            if price < 0:
                issues.append(f"{label} 价格不能为负")
        except ValueError:
            issues.append(f"{label} 价格格式非法：{sku.price}")
        if sku.stock < 0:
            issues.append(f"{label} 库存不能为负")

    if not product.images:
        issues.append("缺少商品图片")
    return issues


def require_valid(product: Product) -> None:
    """校验失败则抛 ValidationError。"""
    issues = validate_product(product)
    if issues:
        raise ValidationError("；".join(issues))


def validate_platform_payload(payload: dict[str, Any], platform: str) -> list[str]:
    """校验平台适配器产出的 payload 必填项。"""
    issues: list[str] = []
    required = {
        "douyin": ["title", "category", "sku", "price", "stock"],
        "kuaituantuan": ["title", "category", "price", "images"],
        "jushuitan": ["title", "sku", "price", "stock"],
        "yxlz": ["title", "category", "price", "stock"],
    }.get(platform, [])
    for key in required:
        if payload.get(key) in (None, "", [], {}):
            issues.append(f"缺少必填字段 {key}")
    return issues
