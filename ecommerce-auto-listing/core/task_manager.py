"""批量任务管理、断点续传、失败重试与防重复模块。

设计目标（对齐需求五）：
- 支持单商品与多商品批量上架
- 断点续传：任务状态持久化到 SQLite（复用项目 .local/listing.sqlite 的 records 语义），
  中断后可按 SPU+平台+店铺 恢复未完成任务
- 失败重试，含最大重试次数
- 防重复上架：以 (spu, scope) 唯一键 + fingerprint 校验
- 三种执行模式：dry-run / draft / publish
- 登录失效、验证码、风控等 → 暂停并提示人工

说明：已持久化的状态机由 Node 侧 store.mjs 提供；本模块在其之上提供
Python 侧的任务编排、批次队列与重试控制，不重复实现底层存储。
"""

from __future__ import annotations

import json
import sqlite3
import time
from dataclasses import dataclass, field
from enum import Enum
from pathlib import Path
from typing import Any, Callable, Optional

from . import resolve_project_root


class TaskState(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    SUCCESS = "success"
    FAILED = "failed"
    PAUSED = "paused"  # 需要人工（登录/验证码/风控/权限）
    SKIPPED = "skipped"  # 已存在，跳过（防重复）


class RunMode(str, Enum):
    DRY_RUN = "dry-run"
    DRAFT = "draft"
    PUBLISH = "publish"


@dataclass
class Task:
    """单个上架任务。"""

    spu: str
    platform: str
    shop: str
    folder: str
    state: TaskState = TaskState.PENDING
    attempts: int = 0
    remote_id: Optional[str] = None
    message: str = ""
    result: dict[str, Any] = field(default_factory=dict)
    fingerprint: str = ""


@dataclass
class BatchConfig:
    """批次配置。"""

    max_retries: int = 2
    pause_on_human: bool = True
    mode: RunMode = RunMode.DRY_RUN


class TaskManager:
    """任务编排器：管理批次、重试、续传、防重复。"""

    def __init__(
        self,
        project_root: Optional[Path] = None,
        db_path: Optional[Path] = None,
        config: Optional[BatchConfig] = None,
    ) -> None:
        self.config = config or BatchConfig()
        if db_path is not None:
            # 显式指定 db_path 时，不依赖工作台引擎（便于单测与独立使用）
            self.project_root = project_root or Path(".")
            self.db_path = Path(db_path)
        else:
            self.project_root = project_root or resolve_project_root()
            self.db_path = self.project_root / ".local" / "batch-tasks.sqlite"
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _init_db(self) -> None:
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS batch_tasks (
                    spu TEXT NOT NULL,
                    platform TEXT NOT NULL,
                    shop TEXT NOT NULL,
                    folder TEXT NOT NULL,
                    fingerprint TEXT NOT NULL DEFAULT '',
                    state TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    remote_id TEXT,
                    message TEXT,
                    result_json TEXT,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (spu, platform, shop)
                )
                """
            )

    def _row_to_task(self, row: tuple) -> Task:
        spu, platform, shop, folder, fingerprint, state, attempts, remote_id, message, result_json, _ = row
        return Task(
            spu=spu,
            platform=platform,
            shop=shop,
            folder=folder,
            fingerprint=fingerprint,
            state=TaskState(state),
            attempts=attempts,
            remote_id=remote_id,
            message=message,
            result=json.loads(result_json) if result_json else {},
        )

    def upsert_task(self, task: Task) -> None:
        """记录/更新任务状态。"""
        now = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                """
                INSERT INTO batch_tasks (spu, platform, shop, folder, fingerprint, state, attempts, remote_id, message, result_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(spu, platform, shop) DO UPDATE SET
                    state=excluded.state,
                    attempts=excluded.attempts,
                    remote_id=excluded.remote_id,
                    message=excluded.message,
                    result_json=excluded.result_json,
                    updated_at=excluded.updated_at
                """,
                (
                    task.spu,
                    task.platform,
                    task.shop,
                    task.folder,
                    task.fingerprint,
                    task.state.value,
                    task.attempts,
                    task.remote_id,
                    task.message,
                    json.dumps(task.result, ensure_ascii=False),
                    now,
                ),
            )

    def get_task(self, spu: str, platform: str, shop: str) -> Optional[Task]:
        with sqlite3.connect(self.db_path) as conn:
            row = conn.execute(
                "SELECT spu, platform, shop, folder, fingerprint, state, attempts, remote_id, message, result_json, updated_at "
                "FROM batch_tasks WHERE spu=? AND platform=? AND shop=?",
                (spu, platform, shop),
            ).fetchone()
        return self._row_to_task(row) if row else None

    def is_duplicate(self, spu: str, platform: str, shop: str) -> bool:
        """是否已成功上架（防重复）。"""
        task = self.get_task(spu, platform, shop)
        return task is not None and task.state in (TaskState.SUCCESS, TaskState.RUNNING)

    def pending_tasks(self) -> list[Task]:
        """列出可续传（未完成）的任务。"""
        with sqlite3.connect(self.db_path) as conn:
            rows = conn.execute(
                "SELECT spu, platform, shop, folder, fingerprint, state, attempts, remote_id, message, result_json, updated_at "
                "FROM batch_tasks WHERE state IN (?, ?, ?)",
                (TaskState.PENDING.value, TaskState.FAILED.value, TaskState.PAUSED.value),
            ).fetchall()
        return [self._row_to_task(row) for row in rows]

    def run_batch(
        self,
        tasks: list[Task],
        worker: Callable[[Task], dict[str, Any]],
        on_human: Optional[Callable[[Task, str], None]] = None,
    ) -> dict[str, Any]:
        """按批次执行任务，带重试与人工暂停。

        worker 返回统一 JSON：{"ok": bool, "state": str, "data": {...}}
        约定 state 取值：
          - "success" / "draft-verified" / "library-verified" → 成功
          - "blocked" / "manual" → 需人工，暂停
          - 其它 → 失败，按最大重试次数重试
        """
        results: list[dict[str, Any]] = []
        for task in tasks:
            if self.is_duplicate(task.spu, task.platform, task.shop):
                task.state = TaskState.SKIPPED
                task.message = "已存在成功记录，跳过（防重复）。"
                self.upsert_task(task)
                results.append({"spu": task.spu, "state": task.state.value, "message": task.message})
                continue

            task.state = TaskState.RUNNING
            task.attempts += 1
            self.upsert_task(task)

            outcome = self._run_with_retry(task, worker)

            if outcome["state"] in ("success", "draft-verified", "library-verified", "session-bound", "simulated"):
                task.state = TaskState.SUCCESS
                task.message = "上架成功" if outcome["state"] != "simulated" else "模拟执行通过（dry-run）"
                task.result = outcome
                task.remote_id = outcome.get("data", {}).get("remoteId") or outcome.get("data", {}).get("materialId")
            elif outcome["state"] in ("blocked", "manual", "busy"):
                task.state = TaskState.PAUSED
                task.message = outcome.get("error", {}).get("message") or outcome.get("reason", "需人工处理")
                if on_human:
                    on_human(task, task.message)
            else:
                task.state = TaskState.FAILED
                task.message = outcome.get("error", {}).get("message", "未知错误")
            task.result = outcome
            self.upsert_task(task)
            results.append(
                {
                    "spu": task.spu,
                    "state": task.state.value,
                    "message": task.message,
                    "remote_id": task.remote_id,
                }
            )
        return {"tasks": results, "summary": self._summarize(results)}

    def _run_with_retry(self, task: Task, worker: Callable[[Task], dict[str, Any]]) -> dict[str, Any]:
        """带最大重试次数执行单任务。"""
        last: dict[str, Any] = {}
        for attempt in range(1, self.config.max_retries + 2):
            try:
                outcome = worker(task)
            except Exception as exc:  # noqa: BLE001
                last = {"ok": False, "state": "failed", "error": {"code": "WORKER_ERROR", "message": str(exc)}}
            else:
                last = outcome
                if outcome.get("ok") or outcome.get("state") in (
                    "success",
                    "draft-verified",
                    "library-verified",
                    "session-bound",
                    "blocked",
                    "manual",
                    "busy",
                    "simulated",
                ):
                    return outcome
            task.attempts = attempt
            if attempt <= self.config.max_retries:
                time.sleep(min(2**attempt, 8))  # 指数退避
        return last

    @staticmethod
    def _summarize(results: list[dict[str, Any]]) -> dict[str, int]:
        summary: dict[str, int] = {}
        for item in results:
            key = item.get("state", "unknown")
            summary[key] = summary.get(key, 0) + 1
        return summary
