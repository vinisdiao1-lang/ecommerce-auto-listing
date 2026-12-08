"""自动化测试：核心模块单元测试。

运行：python3 -m pytest tests/ 或 python3 -m unittest discover tests/
（无 pytest 时可用 unittest 直接运行）
"""

from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core.product_parser import ProductError, read_batch, read_product  # noqa: E402
from core.validator import ValidationError, require_valid, validate_product  # noqa: E402
from core.task_manager import BatchConfig, RunMode, Task, TaskManager, TaskState  # noqa: E402


class TestProductParser(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def _make_product(self, name: str, manifest: dict) -> Path:
        folder = self.root / name
        (folder / "主图").mkdir(parents=True)
        (folder / "详情图").mkdir(parents=True)
        # 生成两张最小 PNG
        png = bytes.fromhex(
            "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489"
            "0000000d49444154789c6260000000060004000000"
        )
        # 用最小有效 1x1 PNG
        import struct
        import zlib

        def make_png():
            sig = b"\x89PNG\r\n\x1a\n"
            ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
            ihdr = b"IHDR" + ihdr + struct.pack(">I", zlib.crc32(b"IHDR" + ihdr[4:]) & 0xFFFFFFFF)
            idat = zlib.compress(b"\x00\x00\x00\x00")
            idat = b"IDAT" + idat + struct.pack(">I", zlib.crc32(b"IDAT" + idat[4:]) & 0xFFFFFFFF)
            iend = b"IEND" + struct.pack(">I", zlib.crc32(b"IEND") & 0xFFFFFFFF)
            return sig + ihdr + idat + iend

        png_data = make_png()
        (folder / "主图" / "主图1.png").write_bytes(png_data)
        (folder / "详情图" / "详情图1.png").write_bytes(png_data)
        (folder / "product.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        return folder

    def test_read_valid_product(self):
        folder = self._make_product(
            "p1",
            {
                "spu": "TEST-1",
                "title": "测试商品",
                "categoryPath": ["服装", "女装", "棉衣"],
                "attributes": {"品牌": "X"},
                "skus": [{"code": "TEST-1-M", "specs": {"颜色": "灰", "尺码": "M"}, "price": "99.00", "stock": 10}],
                "mainImages": ["主图/主图1.png"],
                "detailImages": ["详情图/详情图1.png"],
            },
        )
        product = read_product(folder)
        self.assertEqual(product.spu, "TEST-1")
        self.assertEqual(len(product.skus), 1)
        self.assertEqual(product.skus[0].price, "99.00")
        self.assertEqual(len(product.images), 2)
        self.assertTrue(product.fingerprint)

    def test_read_missing_required(self):
        folder = self._make_product(
            "p2",
            {"spu": "", "title": "x", "categoryPath": ["a"], "skus": [{"code": "c", "specs": {"颜色": "红"}, "price": "1.00", "stock": 1}]},
        )
        with self.assertRaises(ProductError):
            read_product(folder)

    def test_read_invalid_price(self):
        folder = self._make_product(
            "p3",
            {"spu": "T", "title": "x", "categoryPath": ["a"], "skus": [{"code": "c", "specs": {"颜色": "红"}, "price": "1.234", "stock": 1}]},
        )
        with self.assertRaises(ProductError):
            read_product(folder)

    def test_duplicate_sku(self):
        folder = self._make_product(
            "p4",
            {
                "spu": "T",
                "title": "x",
                "categoryPath": ["a"],
                "skus": [
                    {"code": "c", "specs": {"颜色": "红"}, "price": "1.00", "stock": 1},
                    {"code": "c", "specs": {"颜色": "蓝"}, "price": "1.00", "stock": 1},
                ],
            },
        )
        with self.assertRaises(ProductError):
            read_product(folder)


class TestValidator(unittest.TestCase):
    def test_valid(self):
        from core.product_parser import ImageAsset, Product, Sku

        product = Product(
            spu="S",
            title="T",
            category_path=["a"],
            skus=[Sku("c", {"颜色": "红"}, "1.00", 1)],
            images=[ImageAsset(Path("/tmp/x.png"), "abc", "main")],
        )
        self.assertEqual(validate_product(product), [])

    def test_missing_sku(self):
        from core.product_parser import Product

        product = Product(spu="S", title="T", category_path=["a"])
        issues = validate_product(product)
        self.assertTrue(any("SKU" in i for i in issues))

    def test_require_valid_raises(self):
        from core.product_parser import Product

        product = Product(spu="", title="", category_path=[])
        with self.assertRaises(ValidationError):
            require_valid(product)


class TestPlatformAdapters(unittest.TestCase):
    """平台适配器实现状态测试。"""

    def test_yxlz_implemented(self):
        from platforms.yxlz import YxlzAdapter

        adapter = YxlzAdapter.__new__(YxlzAdapter)
        self.assertTrue(adapter.implemented)
        self.assertEqual(adapter.platform_id, "yxlz")
        self.assertIn("自动上架", adapter.capabilities)

    def test_registry_lists_yxlz(self):
        from platforms.registry import list_platforms

        platforms = {p["id"]: p for p in list_platforms()}
        self.assertIn("yxlz", platforms)
        self.assertTrue(platforms["yxlz"]["implemented"])


class TestTaskManager(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db = Path(self.tmp.name) / "tasks.sqlite"
        self.manager = TaskManager(db_path=self.db, config=BatchConfig(max_retries=1))

    def tearDown(self) -> None:
        self.tmp.cleanup()

    def test_dedup(self):
        task = Task(spu="S1", platform="ktt", shop="shop", folder="/tmp/x")
        self.manager.upsert_task(task)
        self.assertFalse(self.manager.is_duplicate("S1", "ktt", "shop"))

        task.state = TaskState.SUCCESS
        self.manager.upsert_task(task)
        self.assertTrue(self.manager.is_duplicate("S1", "ktt", "shop"))

    def test_run_batch_success_and_retry(self):
        calls = {"n": 0}

        def worker(t: Task):
            calls["n"] += 1
            if calls["n"] == 1:
                return {"ok": False, "state": "failed", "error": {"message": "临时失败"}}
            return {"ok": True, "state": "library-verified", "data": {"materialId": "123"}}

        tasks = [Task(spu="S2", platform="ktt", shop="shop", folder="/tmp/x")]
        result = self.manager.run_batch(tasks, worker)
        self.assertEqual(result["summary"].get("success", 0), 1)
        self.assertEqual(calls["n"], 2)  # 重试了一次

    def test_pause_on_human(self):
        def worker(t: Task):
            return {"ok": False, "state": "manual", "error": {"message": "需人工验证"}}

        tasks = [Task(spu="S3", platform="douyin", shop="shop", folder="/tmp/x")]
        result = self.manager.run_batch(tasks, worker)
        self.assertEqual(result["summary"].get("paused", 0), 1)


if __name__ == "__main__":
    unittest.main(verbosity=2)
