"""图片和视频上传模块（抽象层）。

当前图片上传由各平台浏览器流程内完成（已验证），本模块提供：
- 图片素材的只读校验与归一化
- 上传结果的记录接口（不重写已验证的上传逻辑）
- 预留视频上传位（标注待实现）

实际上传动作在 platforms/* 中通过浏览器流程完成，本模块不重复实现。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from .product_parser import ImageAsset, ProductError

SUPPORTED_IMAGE = {".png", ".jpg", ".jpeg", ".webp"}
SUPPORTED_VIDEO = {".mp4", ".mov", ".avi"}


def filter_upload_images(assets: list[ImageAsset], max_count: int = 9) -> list[ImageAsset]:
    """过滤可上传图片，限制数量。"""
    result = [a for a in assets if a.path.suffix.lower() in SUPPORTED_IMAGE]
    if len(result) > max_count:
        raise ProductError(f"图片数量超过上限 {max_count} 张。")
    return result


def classify_assets(assets: list[ImageAsset]) -> dict[str, list[ImageAsset]]:
    """按角色分类图片。"""
    result: dict[str, list[ImageAsset]] = {"main": [], "detail": [], "source": [], "reference": []}
    for asset in assets:
        result.setdefault(asset.role, []).append(asset)
    return result


def resolve_video(path: str | Path) -> Path:
    """校验视频文件（当前仅做存在性校验，上传标记为待实现）。"""
    target = Path(path).resolve()
    if not target.is_file():
        raise ProductError(f"视频文件不存在：{path}")
    if target.suffix.lower() not in SUPPORTED_VIDEO:
        raise ProductError(f"不支持的视频格式：{target.suffix}")
    return target


def upload_images_hook(backend: Any, assets: list[ImageAsset], **kwargs: Any) -> dict[str, Any]:
    """图片上传钩子——默认走平台浏览器流程，此处返回待实现提示。

    实际调用方应使用平台适配器的 upload 方法（已验证），本函数仅作接口占位。
    """
    return {
        "state": "delegated",
        "reason": "图片上传由平台浏览器流程完成，请调用对应平台模块。",
        "count": len(assets),
    }
