---
name: antigravity-ecommerce
description: 使用本机商品上架工作台处理电商素材、琳琅 AI 一键主图和详情页、抖店草稿、快团团商品库与团购图文，以及查询和恢复上架任务。适用于用户要求用反重力接手这套本地流程。
---

# 商品上架工作台

在包含此技能的本地项目根目录运行。macOS 用 `bash scripts/ecommerce-local <动作> --agent antigravity`。Windows 用 `.\scripts\ecommerce-local.cmd <动作> --agent antigravity`。带参数的动作加 `--input <绝对路径的 JSON 文件>`，也可用 `--input -` 从标准输入读取。遵循 [商品分析与图文规则](../../../PRODUCT_EDITORIAL.md)；需要操作路径和完整命令时看 [反重力接入说明](../../../反重力接入.md)。

| 用户意图 | 动作与 JSON 参数 |
| --- | --- |
| 检查环境、只读验收 | `doctor` 或 `acceptance`；指定素材用 `folder`，无浏览器时加 `browser:false` |
| 查素材、工作台和任务 | `material` 传 `folder`，`kind` 为 `source`、`prepared` 或 `batch`；`status`；`task-show` 传 `id` |
| 工作台任务待分析或可恢复 | 用 `task-show` 看实际图片，再以 `task-analyze` 传原 `id` 和 `analysis:{features,scenario,unknowns}`；可恢复的原任务用 `task-resume` |
| 先校验、再出图 | `plan` 或 `generate`，传 `folder` 与 `analysis`。用户指定全能图片 G2.6 的一键主图、详情页各 1 张时传 `imageWorkflow:"one-click-g26"`。继续查询时复用完全相同参数；结果为 `images-ready` 后核对实图，用返回的素材 `folder` 继续 |
| 抖店草稿 | 先以 `draft` 本地校验，传 `folder`、`platform:"doudian"`、`kind:"prepared"`。用户要求保存时加 `execute:true`。凭 `draft-readback` 和 `remoteId` 核对已保存草稿 |
| 快团团商品库 | `ktt-library` 传准备好的 `folder`，多品类/多 SKU 传 `flexible:true`，用户要求保存时加 `execute:true` |
| 快团团团购介绍 | `ktt-group` 传商品库完整标题 `productTitle`、活动标题 `title`、`analysis`，支持经典三段（`opening`/`recommendation`/`tips`+`images`）或小红书风多段交替 `blocks`；传 `savePreview:true` 会在回读后点击「保存预览」并校验「预览中」卡片（绝不点「发布」）。用户要求编辑时加 `execute:true` |
| 快团团自动上架（单品/批量） | `ktt-auto`（单目录 `folder`）或 `ktt-batch`（批量父目录 `batchDir`），也可直接运行 `npm run ktt:auto -- run/batch/init/status`。内置图片规范化、多品类多 SKU 入库、小红书图文、保存预览回读、SQLite 断点续传与防重复；传 `execute:true` 执行写入，省略时为 dry-run |
| 检查平台会话 | `inspect` 传 `platform`。默认沿用本机绑定，已有会话可明确提供 `shop`、`space`、`page` |

先看原产品图和资料。设计参考图用于风格，新任务默认主图 1:1、详情图 9:16。快团团开场写目标人群在真实场景下的具体顾虑，推荐段用已核实的实物特征回应，可适当加贴合场景的表情。团购正文按开场文字、主图、推荐段、详情图、选购提示排列。保存前确认生成图保留实际花纹、颜色、外观和规格。

优先用固定脚本。当前自动写入范围是已核验的单 SKU 棉衣类目。袜子已在两平台实测，但这一类仍需用已授权的 ego(lite) 会话按 [平台操作说明](../../../反重力接入.md#类目变化和第一次操作)核对后处理。聚水潭写入尚未实现。浏览器提示登录、验证码或风控时停在原任务，交用户处理。页面变化先只读核对；遇到 `busy`、保存结果不明或同名多条时，先回查平台和现有任务。已保存的任务不重复提交。

按程序输出和平台回读区分出图受理、图片交付、草稿待提交、商品库已核验和团购编辑页已填。保存草稿、入商品库及填写开团页仅在用户要求时操作。正式发布、开团及调整线上原有商品价格和库存需单独授权。
