---
name: ecommerce-auto-listing
display_name: 电商自动上架
description: 标准化电商自动上架技能包，支持抖店、快团团、聚水潭等平台的商品素材读取、标准化、批量上架、断点续传、防重复与异常恢复。统一 CLI 入口，跨 WorkBuddy / Codex 使用。
description_zh: 一条命令完成电商商品素材校验、标准化与多平台批量上架，含断点续传、防重复、重试与人工暂停。
description_en: Standardized e-commerce auto-listing skill with unified CLI for multi-platform batch listing, resume, dedup, retry and human-in-the-loop.
version: "1.0.0"
author: Ecommerce Auto-Listing
---

# 电商自动上架（ecommerce-auto-listing）

统一、可复用、可迁移、可批量执行的电商上架技能包。将已验证的上架工作流封装为独立脚本与模块，供 WorkBuddy / Codex 等支持 Agent Skills 的工具调用。

## 核心原则

- **复用已验证逻辑**：浏览器操作、DOM 定位、字段映射等已验证能力封装在 Node 执行引擎（项目 `src/agent-cli.mjs` 及 `ego-*` 模块）中，本技能包不重写。
- **确定性优先，低 Token 消耗**：固定、可程序化操作固化为脚本；AI 只负责理解需求、任务分发、复杂页面判断与异常处理，不逐步重复点击/填表。
- **跨 Agent 兼容**：统一 CLI + 标准 JSON 输入输出；宿主差异通过 `adapters/` 隔离。
- **不硬编码**：路径/账号/Cookie/API Key 通过环境变量与配置管理。

## 快速开始

```bash
# 1. 安装依赖（macOS）
bash scripts/install.sh

# 2. 环境检查
python3 scripts/check_environment.py

# 3. 查看平台能力
python3 scripts/run.py list-platforms

# 4. 检查平台会话
python3 scripts/run.py inspect --platform douyin

# 5. 单商品模拟上架（dry-run，不写数据）
python3 scripts/run.py submit --platform douyin --folder /path/to/product --mode dry-run

# 6. 批量上架（dry-run）
python3 scripts/run.py batch --platform ktt --batch-dir /path/to/batch --mode dry-run
```

## 三种执行模式

| 模式 | 说明 | 是否写数据 |
| --- | --- | --- |
| `dry-run` | 模拟执行，仅校验字段与流程 | 否 |
| `draft` | 保存草稿 / 入库 | 保存草稿，不发布 |
| `publish` | 正式发布 | **需业务方明确授权** |

> 正式发布、开团及修改在售商品价格/库存需单独授权，禁止未经授权操作。

## 平台能力

| 平台 | 状态 | 能力 |
| --- | --- | --- |
| 抖店 douyin | 已实现 | 单 SKU 服装→女装→棉衣 草稿（已验证） |
| 快团团 kuaituantuan | 已实现 | 商品库入库 + 团购图文（已验证） |
| 聚水潭 jushuitan | 待实现 | — |
| 优享丽州 yxlz | 已实现 | 会话绑定 + 自动上架（已验证，单 SKU 单产品图） |

## 标准 JSON 输入输出

输入（`--input` 文件或 stdin）：

```json
{
  "folder": "/absolute/path/to/product",
  "mode": "dry-run",
  "shop": "店铺名",
  "space": "0",
  "page": "p1"
}
```

输出（单行 JSON）：

```json
{"ok": true, "state": "complete", "data": {...}}
{"ok": false, "state": "blocked", "error": {"code": "...", "message": "..."}}
```

## 商品数据格式

见 `assets/product_template.xlsx` 与 `references/workflow.md`。核心字段：

```json
{
  "spu": "SPU-CODE",
  "title": "商品标题",
  "categoryPath": ["一级", "二级", "三级"],
  "attributes": {"品牌": "X", "型号": "Y"},
  "skus": [
    {"code": "SKU-CODE", "specs": {"颜色": "灰", "尺码": "M"}, "price": "99.00", "stock": 100}
  ]
}
```

## 稳定性保障

- 单商品与批量上架
- 断点续传（任务状态持久化，中断可恢复）
- 失败重试（最大重试次数可配）
- 发布前校验必填字段/图片/价格/库存/规格
- 防重复上架（spu+平台+店铺 唯一键 + 指纹校验）
- 登录失效/验证码/风控/权限不足 → 暂停并提示人工
- 执行日志与结果报告

## 参考

- 工作流说明：`references/workflow.md`
- 故障排查：`references/troubleshooting.md`
- WorkBuddy 导入：`references/workflow.md` 的「宿主接入」章节
- Codex 安装：`references/workflow.md` 的「宿主接入」章节
