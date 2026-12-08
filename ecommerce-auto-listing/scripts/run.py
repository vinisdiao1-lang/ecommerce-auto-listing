#!/usr/bin/env python3
"""ecommerce-auto-listing 统一 CLI 入口。

用法：
    python3 run.py list-platforms
    python3 run.py inspect --platform douyin
    python3 run.py submit --platform douyin --folder <目录> --mode dry-run|draft|publish
    python3 run.py batch --platform ktt --batch-dir <目录> --mode dry-run
    python3 run.py doctor

标准 JSON 输入：通过 --input <json文件> 或 --input -（stdin）传入结构化参数。
标准 JSON 输出：单行 JSON，含 ok / state / data / error。
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

# 允许从技能包根目录直接运行（无需安装）
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from core import fail, ok, emit  # noqa: E402
from core.browser import create_backend  # noqa: E402
from core.product_parser import Product, read_batch, read_product  # noqa: E402
from core.task_manager import BatchConfig, RunMode, Task, TaskManager  # noqa: E402
from core.validator import require_valid  # noqa: E402
from platforms.registry import get_platform, list_platforms  # noqa: E402


def _load_input(args: argparse.Namespace) -> dict[str, Any]:
    """加载结构化输入（--input json 文件或 stdin）。"""
    input_path = getattr(args, "input", None)
    if not input_path:
        return {}
    if input_path == "-":
        text = sys.stdin.read()
    else:
        text = Path(input_path).read_text(encoding="utf-8")
    data = json.loads(text)
    if not isinstance(data, dict):
        raise ValueError("输入应为 JSON 对象。")
    return data


def _bindings_for(platform: str, args: argparse.Namespace, input_data: dict[str, Any]) -> dict[str, Any]:
    """合并店铺绑定（命令行 > 输入 > 平台绑定文件）。"""
    from core import resolve_project_root

    bindings: dict[str, Any] = {}
    binding_file = resolve_project_root() / ".local" / "dashboard-platforms.json"
    if binding_file.exists():
        try:
            stored = json.loads(binding_file.read_text(encoding="utf-8"))
            bindings = stored.get(platform, {})
        except json.JSONDecodeError:
            pass
    bindings.update({k: v for k, v in input_data.items() if k in ("shop", "space", "page")})
    if getattr(args, "shop", None):
        bindings["shop"] = args.shop
    if getattr(args, "space", None):
        bindings["space"] = args.space
    if getattr(args, "page", None):
        bindings["page"] = args.page
    return bindings


def cmd_list_platforms(args: argparse.Namespace) -> dict[str, Any]:
    return ok({"platforms": list_platforms()}, action="list-platforms")


def cmd_doctor(args: argparse.Namespace) -> dict[str, Any]:
    backend = create_backend()
    result = backend.run_action("doctor", {})
    return result


def cmd_inspect(args: argparse.Namespace, input_data: dict[str, Any]) -> dict[str, Any]:
    backend = create_backend()
    bindings = _bindings_for(args.platform, args, input_data)
    adapter = get_platform(args.platform, backend, bindings)
    return adapter.inspect()


def cmd_submit(args: argparse.Namespace, input_data: dict[str, Any]) -> dict[str, Any]:
    backend = create_backend()
    folder = args.folder or input_data.get("folder")
    if not folder:
        return fail("请提供 --folder 或输入中的 folder。")
    product = read_product(folder)
    require_valid(product)

    bindings = _bindings_for(args.platform, args, input_data)
    adapter = get_platform(args.platform, backend, bindings)

    mode = args.mode or input_data.get("mode", "dry-run")
    if mode not in ("dry-run", "draft", "publish"):
        return fail("mode 必须是 dry-run、draft 或 publish。")

    result = adapter.submit(product, mode)
    # 归一化输出
    return result


def cmd_batch(args: argparse.Namespace, input_data: dict[str, Any]) -> dict[str, Any]:
    backend = create_backend()
    batch_dir = args.batch_dir or input_data.get("batchDir")
    if not batch_dir:
        return fail("请提供 --batch-dir 或输入中的 batchDir。")
    parsed = read_batch(batch_dir)
    mode = args.mode or input_data.get("mode", "dry-run")
    if mode not in ("dry-run", "draft", "publish"):
        return fail("mode 必须是 dry-run、draft 或 publish。")

    platform = args.platform
    bindings = _bindings_for(platform, args, input_data)
    adapter = get_platform(platform, backend, bindings)

    tasks: list[Task] = []
    for product in parsed["products"]:
        shop = bindings.get("shop", "")
        tasks.append(
            Task(
                spu=product.spu,
                platform=platform,
                shop=shop,
                folder=str(product.folder),
                fingerprint=product.fingerprint,
            )
        )

    config = BatchConfig(mode=RunMode(mode), max_retries=int(args.max_retries or 2))
    manager = TaskManager(config=config)

    def worker(task: Task) -> dict[str, Any]:
        product = read_product(task.folder)
        return adapter.submit(product, mode)

    result = manager.run_batch(tasks, worker)
    result["failures"] = [f for f in parsed["failures"]]
    return ok(result, action="batch")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="ecommerce-auto-listing", description="电商自动上架技能包")
    sub = parser.add_subparsers(dest="command", required=True)

    sub.add_parser("list-platforms", help="列出平台及实现状态")

    doctor = sub.add_parser("doctor", help="检查运行环境")

    inspect = sub.add_parser("inspect", help="检查平台会话")
    inspect.add_argument("--platform", required=True, help="平台 ID")
    inspect.add_argument("--input", help="JSON 输入文件或 -")

    submit = sub.add_parser("submit", help="提交单个商品")
    submit.add_argument("--platform", required=True, help="平台 ID")
    submit.add_argument("--folder", help="商品目录")
    submit.add_argument("--mode", choices=["dry-run", "draft", "publish"], default="dry-run", help="执行模式")
    submit.add_argument("--shop", help="店铺名")
    submit.add_argument("--space", help="ego 空间 ID")
    submit.add_argument("--page", help="页面标签")
    submit.add_argument("--input", help="JSON 输入文件或 -")

    batch = sub.add_parser("batch", help="批量上架")
    batch.add_argument("--platform", required=True, help="平台 ID")
    batch.add_argument("--batch-dir", help="批量商品目录")
    batch.add_argument("--mode", choices=["dry-run", "draft", "publish"], default="dry-run", help="执行模式")
    batch.add_argument("--max-retries", type=int, default=2, help="最大重试次数")
    batch.add_argument("--shop", help="店铺名")
    batch.add_argument("--input", help="JSON 输入文件或 -")

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    input_data = _load_input(args)

    try:
        if args.command == "list-platforms":
            result = cmd_list_platforms(args)
        elif args.command == "doctor":
            result = cmd_doctor(args)
        elif args.command == "inspect":
            result = cmd_inspect(args, input_data)
        elif args.command == "submit":
            result = cmd_submit(args, input_data)
        elif args.command == "batch":
            result = cmd_batch(args, input_data)
        else:
            result = fail(f"未知命令：{args.command}")
    except KeyError as exc:
        result = fail(str(exc), code="UNKNOWN_PLATFORM")
    except Exception as exc:  # noqa: BLE001
        result = fail(str(exc))

    emit(result)
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
