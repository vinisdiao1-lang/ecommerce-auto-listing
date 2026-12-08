"""商品素材读取模块。

复用已验证的 Node 侧 `src/intake.mjs` 读取规则，Python 侧提供：
- product.json 清单解析与标准化
- 图片文件发现与校验
- 批量目录扫描
- 商品数据 → 标准内部结构的归一化

读取到的数据交给各平台适配器使用。本模块不负责上传。
"""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional

IMAGE_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif", ".tif", ".tiff"}
SOURCE_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg"}


class ProductError(RuntimeError):
    """商品数据校验错误。"""


@dataclass
class ImageAsset:
    """图片素材。"""

    path: Path
    sha256: str
    role: str  # main / detail / source / reference


@dataclass
class Sku:
    """SKU 标准化结构。"""

    code: str
    specs: dict[str, str]
    price: str  # 十进制金额字符串，最多两位小数
    stock: int


@dataclass
class Product:
    """标准化商品结构（跨平台共用）。"""

    spu: str
    title: str
    category_path: list[str]
    attributes: dict[str, str] = field(default_factory=dict)
    skus: list[Sku] = field(default_factory=list)
    images: list[ImageAsset] = field(default_factory=list)
    folder: Optional[Path] = None
    fingerprint: str = ""
    source: dict[str, Any] = field(default_factory=dict)

    @property
    def category_key(self) -> str:
        return " > ".join(self.category_path)

    def compute_fingerprint(self) -> str:
        """基于标题、类目、属性、SKU、图片 sha256 计算指纹。"""
        payload = {
            "spu": self.spu,
            "title": self.title,
            "categoryPath": self.category_path,
            "attributes": self.attributes,
            "skus": [
                {"code": s.code, "specs": s.specs, "price": s.price, "stock": s.stock}
                for s in self.skus
            ],
            "images": [(i.role, i.sha256) for i in sorted(self.images, key=lambda x: x.role + str(x.path))],
        }
        self.fingerprint = hashlib.sha256(
            json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8")
        ).hexdigest()
        return self.fingerprint


def _non_empty(value: Any, label: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise ProductError(f"{label}必须是非空文字。")
    return value.strip()


_PRICE_RE = re.compile(r"^\d+(?:\.\d{1,2})?$")


def _read_price(value: Any, label: str) -> str:
    if not isinstance(value, str) or not _PRICE_RE.match(value):
        raise ProductError(f"{label}必须是非负十进制金额字符串，最多两位小数。")
    integer, _, fraction = value.partition(".")
    integer = integer.lstrip("0") or "0"
    return f"{integer}.{(fraction or '').ljust(2, '0')}"


def _read_specs(value: Any, label: str, allow_empty: bool = False) -> dict[str, str]:
    if not isinstance(value, dict):
        raise ProductError(f"{label}必须是 JSON 对象。")
    if not value and not allow_empty:
        raise ProductError(f"{label}必须是非空 JSON 对象。")
    result: dict[str, str] = {}
    for key, text in value.items():
        result[_non_empty(key, f"{label}名称")] = _non_empty(text, f"{label}「{key}」")
    return result


def _read_skus(value: Any) -> list[Sku]:
    if not isinstance(value, list) or not value:
        raise ProductError("skus 至少需要一条 SKU。")
    codes: set[str] = set()
    variants: set[str] = set()
    skus: list[Sku] = []
    for index, item in enumerate(value):
        label = f"第 {index + 1} 条 SKU"
        if not isinstance(item, dict):
            raise ProductError(f"{label}必须是 JSON 对象。")
        code = _non_empty(item.get("code"), f"{label} 编码")
        specs = _read_specs(item.get("specs"), f"{label} 规格")
        price = _read_price(item.get("price"), f"{label} 价格")
        stock = item.get("stock")
        if not isinstance(stock, int) or stock < 0:
            raise ProductError(f"{label}库存必须是非负整数。")
        if code in codes:
            raise ProductError(f"重复的 SKU 编码「{code}」。")
        variant = json.dumps(specs, ensure_ascii=False, sort_keys=True)
        if variant in variants:
            raise ProductError(f"SKU「{code}」的规格组合重复。")
        codes.add(code)
        variants.add(variant)
        skus.append(Sku(code=code, specs=specs, price=price, stock=stock))
    return skus


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _discover_images(folder: Path, directory_names: list[str]) -> list[str]:
    """按目录名发现图片（主图目录 / 详情图目录），返回相对路径字符串列表。"""
    populated: list[list[str]] = []
    for name in directory_names:
        directory = folder / name
        if not directory.is_dir():
            continue
        images = sorted(
            [
                f"{name}/{entry.name}"
                for entry in directory.iterdir()
                if entry.is_file() and entry.name[0] != "." and entry.suffix.lower() in IMAGE_EXTENSIONS
            ],
            key=lambda s: [int(t) if t.isdigit() else t for t in re.split(r"(\d+)", s)],
        )
        if images:
            populated.append(images)
    if len(populated) > 1:
        raise ProductError(f"「{'」和「'.join(directory_names)}」均含图片，请在清单明确列出文件。")
    return populated[0] if populated else []


def _resolve_images(folder: Path, value: Any, field: str, directory_names: list[str]) -> list[ImageAsset]:
    candidates = _discover_images(folder, directory_names) if value is None else value
    if not isinstance(candidates, list) or not candidates:
        raise ProductError(f"{field} 需要至少一张图片。")
    role = directory_names[0].replace("主图", "main").replace("详情图", "detail").replace("main", "main")
    # 角色推断
    if "主图" in directory_names or "main" in directory_names:
        role = "main"
    elif "详情图" in directory_names or "detail" in directory_names:
        role = "detail"
    else:
        role = "source"

    assets: list[ImageAsset] = []
    seen: set[str] = set()
    for candidate in candidates:
        filename = _non_empty(candidate, f"{field} 图片路径")
        target = (folder / filename).resolve()
        if not target.is_relative_to(folder.resolve()):
            raise ProductError(f"{field} 图片「{filename}」指向商品目录之外。")
        if not target.is_file() or not target.stat().st_size:
            raise ProductError(f"图片「{filename}」需要指向非空普通文件。")
        if target.suffix.lower() not in IMAGE_EXTENSIONS:
            raise ProductError(f"{field} 不支持图片扩展名「{filename}」。")
        digest = _sha256(target)
        if digest in seen:
            raise ProductError("该图片在本组重复。")
        seen.add(digest)
        assets.append(ImageAsset(path=target, sha256=digest, role=role))
    return assets


def load_manifest(folder: Path) -> dict[str, Any]:
    """读取 product.json 清单。"""
    manifest_path = folder / "product.json"
    if not manifest_path.is_file():
        raise ProductError(f"无法读取商品清单 {manifest_path}。")
    try:
        data = json.loads(manifest_path.read_text(encoding="utf-8").lstrip("\ufeff"))
    except json.JSONDecodeError as exc:
        raise ProductError(f"product.json 格式错误：{exc}") from exc
    if not isinstance(data, dict):
        raise ProductError("product.json 必须包含一个商品对象。")
    return data


def read_product(folder: str | Path) -> Product:
    """读取已准备（prepared）商品目录：mainImages + detailImages。"""
    root = Path(folder).resolve()
    if not root.is_dir():
        raise ProductError(f"无法打开商品目录「{folder}」。")
    manifest = load_manifest(root)

    spu = _non_empty(manifest.get("spu"), "SPU 编码")
    title = _non_empty(manifest.get("title"), "商品标题")
    category_path = manifest.get("categoryPath")
    if not isinstance(category_path, list) or not category_path:
        raise ProductError("categoryPath 需要至少一级类目。")
    category_path = [_non_empty(x, f"第 {i + 1} 级类目") for i, x in enumerate(category_path)]
    attributes = _read_specs(manifest.get("attributes") or {}, "商品属性", allow_empty=True)
    skus = _read_skus(manifest.get("skus"))

    main_images = _resolve_images(root, manifest.get("mainImages"), "mainImages", ["主图", "main"])
    detail_images = _resolve_images(root, manifest.get("detailImages"), "detailImages", ["详情图", "detail"])

    product = Product(
        spu=spu,
        title=title,
        category_path=category_path,
        attributes=attributes,
        skus=skus,
        images=main_images + detail_images,
        folder=root,
        source=manifest,
    )
    product.compute_fingerprint()
    return product


def read_source_product(folder: str | Path) -> Product:
    """读取源商品目录：单张白底图/产品图，可含参考图。"""
    root = Path(folder).resolve()
    if not root.is_dir():
        raise ProductError(f"无法打开商品目录「{folder}」。")
    manifest = load_manifest(root)

    spu = _non_empty(manifest.get("spu") or manifest.get("merchantCode"), "SPU 编码")
    title = _non_empty(manifest.get("title"), "商品标题")
    category_path = manifest.get("categoryPath")
    if not isinstance(category_path, list) or not category_path:
        raise ProductError("categoryPath 需要至少一级类目。")
    category_path = [_non_empty(x, f"第 {i + 1} 级类目") for i, x in enumerate(category_path)]
    attributes = _read_specs(manifest.get("attributes") or {}, "商品属性", allow_empty=True)

    skus = manifest.get("skus")
    if not skus:
        skus = [
            {
                "code": manifest.get("merchantCode"),
                "specs": manifest.get("specs"),
                "price": str(manifest.get("price")),
                "stock": manifest.get("stock"),
            }
        ]
    parsed_skus = _read_skus(skus)

    product = Product(
        spu=spu,
        title=title,
        category_path=category_path,
        attributes=attributes,
        skus=parsed_skus,
        folder=root,
        source=manifest,
    )
    product.compute_fingerprint()
    return product


def read_batch(folder: str | Path) -> dict[str, Any]:
    """读取批量目录，返回 {products, failures}。"""
    root = Path(folder).resolve()
    if not root.is_dir():
        raise ProductError(f"无法打开批量目录「{folder}」。")
    products: list[Product] = []
    failures: list[dict[str, str]] = []
    for directory in sorted([d for d in root.iterdir() if d.is_dir() and d.name[0] != "."]):
        try:
            products.append(read_product(directory))
        except ProductError as exc:
            failures.append({"folder": str(directory), "message": str(exc)})
    return {"products": products, "failures": failures}
