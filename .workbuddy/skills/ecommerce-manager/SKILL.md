---
name: ecommerce-manager
display_name: 电商自动化总控
display_name_en: Ecommerce Workflow
description: 通过自然语言处理本地电商工作台任务、商品素材、琳琅 AI 出图、抖店草稿、快团团多品类多 SKU 自动上架与保存预览、优享丽州上架及异常恢复。优先调用共用本地程序。
description_zh: 用一句话执行本地商品准备、快团团单品/批量自动上架保存预览、平台草稿及恢复。
description_en: Run and monitor the shared local ecommerce workflow on Windows and macOS.
version: "2.0.0"
author: Ecommerce Workflow
examples_zh:
  - "检查电商环境并做一次只读验收"
  - "把这几个文件夹里的商品批量上架到快团团并保存预览"
  - "查询快团团自动上架进度和商品库编号"
---

# 电商自动化总控（Windows WorkBuddy 适配版）

工作空间选现有商品上架项目根目录。

- **Windows（PowerShell）**：优先调用 `.\scripts\ecommerce-local.cmd <动作> --agent workbuddy` 与 `.\scripts\ktt-auto.cmd <子命令>`。
- **macOS**：调用 `./scripts/ecommerce-local.sh <动作> --agent workbuddy` 与 `./scripts/ktt-auto.sh <子命令>`。
- **Windows 中文/表情传参规范**：带中文或表情符号（如小红书文案）的 JSON 参数，**务必先写成 UTF-8 JSON 文件**，再用 `--input "C:\绝对路径\req.json"` 传入，避免 Windows PowerShell 管道编码乱码（脚本已内置 `chcp 65001` 与 UTF-8 BOM 兼容）。

按用户意图直接选动作：

| 用户意图 | 动作与请求参数 |
| --- | --- |
| 查环境 / 只读验收 | `doctor` 或 `acceptance`（无浏览器可传 `browser:false`） |
| 查项目状态或任务 | `status`；快团团自动上架进度用 `.\scripts\ktt-auto.cmd status`；面板任务用 `task-show` 传 `id` |
| 校验或整理商品目录 | `material`，传 `folder` 和可选 `kind`（`source`、`prepared` 或 `batch`） |
| **快团团单品/批量自动上架（含小红书图文 + 保存预览）** | `ktt-auto`（单目录 `folder`）或 `ktt-batch`（批量父目录 `batchDir`），或直接运行 `.\scripts\ktt-auto.cmd run/batch/init/status`。省略 `execute:true`（或加 `--dry-run`）只做本地校验；加 `execute:true` 自动完成：**图片规范化 → 商品库多品类多 SKU 入库回读 → 填小红书风图文 → 点击「保存预览」→ 刷新回读「预览中」**（绝不自动点「发布」） |
| 快团团商品库（单步） | `ktt-library`，传准备好的 `folder`，多品类/多 SKU 传 `flexible:true`，保存时传 `execute:true` |
| 快团团团购图文（单步） | `ktt-group`，传 `productTitle`、`title`、`analysis`，支持经典三段或小红书风多段 `blocks`；传 `savePreview:true` 会在回读后点击「保存预览」并校验「预览中」 |
| 出图前分析产品 / 琳琅 AI 出图 | 先读 `PRODUCT_EDITORIAL.md` 看产品图，用 `task-analyze` 回填分析，或用 `plan` / `generate` 出图 |
| 检查平台浏览器 | `inspect`，传 `platform`（`doudian`、`ktt`、`yxlz`、`jushuitan`），必要时传 `shop`、`space`、`page` |
| 抖店草稿 / 读回 | `draft`（传 `folder`、`platform:"doudian"`），读回用 `draft-readback` 传 `remoteId` |
| 优享丽州上架 | `yxlz-listing`，传 `folder`、`platform:"yxlz"`，实际写入传 `execute:true` |
| 恢复工作台任务 | `task-show` 后按状态运行 `task-resume` |

## 收到用户发来的多个图片文件夹时（标准作业流程）

1. **先逐张看清全部实拍图**：确认实际品类、颜色、细节与搭配。如果一个目录里混放了不同商品或无关图片，先拆分成独立商品并向用户确认拆分方案与价格，绝不把无关图片混入同一商品。
2. **先查重再准备队列**：运行 `.\scripts\ktt-auto.cmd status` 检查是否已入库/已预览；按 `products-queue\_TEMPLATE` 结构生成每个商品的 `product.json`（支持简写 `price` + `colors` + `sizes` 自动展开多 SKU）和 `group-copy.json`（小红书风多段 `blocks`，紧扣真实场景痛点与表情符号，**严禁编造成分百分比、容量毫升数、平铺尺寸及违禁绝对化词**）。
3. **先干跑校验再实跑**：先执行 `.\scripts\ktt-auto.cmd batch "<批量目录>" --dry-run` 校验图片、类目、SKU 与违禁词；全部 `simulated` 后再去掉 `--dry-run` 正式执行。
4. **安全边界与汇报**：自动流程最终停在快团团「**保存预览**」（必须刷新「团购活动」回读到 `预览中` 才算成功），**禁止未经授权点击「发布」**。遇到登录失效、验证码、风控或未知弹窗时，任务会自动暂停并交还浏览器，等用户处理完后重跑同一命令即可断点续传（已完成商品自动防重复跳过）。
