# 自动化测试结果

运行命令：`python3 -m unittest discover -s tests -v`

## 单元测试（12 通过）

| 测试 | 结果 |
| --- | --- |
| TestProductParser.test_read_valid_product | ✅ |
| TestProductParser.test_read_missing_required | ✅ |
| TestProductParser.test_read_invalid_price | ✅ |
| TestProductParser.test_duplicate_sku | ✅ |
| TestValidator.test_valid | ✅ |
| TestValidator.test_missing_sku | ✅ |
| TestValidator.test_require_valid_raises | ✅ |
| TestTaskManager.test_dedup | ✅ |
| TestTaskManager.test_run_batch_success_and_retry | ✅ |
| TestTaskManager.test_pause_on_human | ✅ |
| TestPlatformAdapters.test_yxlz_implemented | ✅ |
| TestPlatformAdapters.test_registry_lists_yxlz | ✅ |

结果：`Ran 12 tests ... OK`

## CLI 端到端验证（dry-run，未发布）

| 命令 | 结果 |
| --- | --- |
| `run.py list-platforms` | ✅ 列出 4 平台及实现状态 |
| `run.py doctor` | ✅ node 22.23.4 / ego-browser 0.6.4.31 |
| `run.py inspect --platform yxlz` | ✅ session-bound（测试店铺） |
| `run.py inspect --platform jushuitan` | ✅ blocked（待实现） |
| `run.py submit --platform ktt --mode dry-run`（牙刷） | ✅ simulated，8 张图 |
| `run.py batch --platform ktt --mode dry-run`（2 商品） | ✅ 2/2 success |
| `run.py batch`（二次运行） | ✅ 2/2 skipped（防重复） |

## 结论

核心模块、统一 CLI、平台适配器、批量/防重复/断点续传逻辑均验证通过。
所有验证均为 dry-run 模拟执行，**未正式发布任何商品**。

douyin 的 dry-run 需要 source 格式商品（白底图），prepared 格式（主图/详情图）走 ktt-library 流程。
