# ecommerce-auto-listing 工作流说明

本文档描述已实现功能、未实现功能、商品数据格式、宿主接入方式与已知限制。

## 一、已实现功能

| 模块 | 状态 | 说明 |
| --- | --- | --- |
| 商品素材读取 | ✅ | `core/product_parser.py`：product.json 解析、图片校验、SHA256 指纹、批量目录扫描 |
| 商品信息提取 | ✅ | 从 product.json 提取 spu/title/类目/属性/SKU/图片 |
| 商品数据标准化 | ✅ | 统一 Product/Sku/ImageAsset 结构，跨平台共用 |
| 图片上传 | ⚠️ 部分 | 图片上传由平台浏览器流程完成（已验证）；视频上传待实现 |
| SKU/规格/价格/库存 | ✅ | 标准化解析与校验；平台映射见 field_mapping.yaml |
| 浏览器连接与操作 | ✅ | `core/browser.py` 统一接口，默认复用 Node 引擎（内部 ego-browser） |
| 抖店上架 | ✅ 草稿 | 单 SKU 服装→女装→棉衣 自动保存草稿（已验证）；发布需授权 |
| 快团团上架 | ✅ | 商品库入库（棉衣/牙刷）+ 团购图文（已验证）；开团需授权 |
| 聚水潭上架 | ❌ 待实现 | 无已验证写入流程 |
| 优享丽州 | ⚠️ 会话接入 | inspect 可用；自动上架待实现 |
| 商品信息校验 | ✅ | `core/validator.py` 发布前必填字段/图片/价格/库存/规格检查 |
| 批量任务管理 | ✅ | `core/task_manager.py` 批次队列、断点续传、防重复、重试 |
| 异常恢复与重试 | ✅ | 最大重试次数 + 指数退避；登录/验证码/风控 → 暂停人工 |
| 执行日志与结果报告 | ✅ | 任务状态持久化到 SQLite；Node 侧 agent-runs.jsonl |

## 二、未实现 / 待验证功能

- 聚水潭上架写入流程（本项目无已验证流程）
- 优享丽州自动填写/提交（会话已接入，表单已逆向，脚本未封装）
- 抖店牙刷等标品类目自动流程（标品匹配复杂，需单独逆向）
- 抖店正式发布（设计上需人工授权，脚本停在草稿/待提交状态）
- 视频上传（仅校验存在性，未接入平台上传）

## 三、商品数据格式

单个商品目录结构：

```
product/
├── product.json        # 商品清单（见下）
├── 主图/
│   ├── 主图1.png
│   └── ...
└── 详情图/
    ├── 详情图1.png
    └── ...
```

`product.json` 字段：

| 字段 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| spu | string | ✅ | SPU 编码 |
| title | string | ✅ | 商品标题 |
| categoryPath | string[] | ✅ | 类目路径（1~3 级） |
| attributes | object | 可选 | 品牌/型号等属性 |
| skus | array | ✅ | SKU 数组 |
| skus[].code | string | ✅ | SKU 编码（字母数字连字符下划线） |
| skus[].specs | object | ✅ | 规格（颜色/尺码/数量等） |
| skus[].price | string | ✅ | 价格（最多两位小数） |
| skus[].stock | int | ✅ | 库存（非负整数） |
| mainImages | string[] | ✅ | 主图相对路径（或放「主图」目录） |
| detailImages | string[] | 可选 | 详情图相对路径（或放「详情图」目录） |

批量目录：父目录下多个商品子目录。

## 四、宿主接入

### WorkBuddy

1. 将 `ecommerce-auto-listing` 目录复制或软链到 `~/.workbuddy/skills/ecommerce-auto-listing`。
2. 设置环境变量（可选，见 `.env.example`）：`ECOMMERCE_PROJECT_ROOT` 指向含 `src/agent-cli.mjs` 的项目。
3. 重启 WorkBuddy 会话以加载技能。
4. 在对话中直接调用 `scripts/run.py`，或让 AI 按 SKILL.md 指令编排。

### Codex

1. 将技能目录复制到 `~/.agents/skills/ecommerce-auto-listing`（或 Codex 识别的技能目录）。
2. 安装依赖：`bash scripts/install.sh`。
3. 设置 `ECOMMERCE_PROJECT_ROOT`、`EGO_BROWSER_CLI` 等环境变量。
4. 通过 `scripts/run.py` 统一调用；Codex 专属能力与通用执行逻辑已分离（`adapters/codex.py`）。

### 通用（独立执行）

执行引擎与宿主无关，可直接：

```bash
python3 scripts/run.py doctor
python3 scripts/run.py submit --platform douyin --folder <目录> --mode dry-run
```

## 五、已知限制

- 平台自动化强依赖 ego(lite) 已登录会话；登录态/授权凭证不随技能包迁移，需重新登录。
- 各平台页面结构可能变化，定位规则固化在 Node 侧 `ego-*` 模块与 `config/field_mapping.yaml`，页面改版需同步更新。
- 抖店标品（牙刷等）流程与普通商品差异大，尚未封装为脚本。
- 正式发布/开团/改价改库存一律需人工授权，脚本不会自动执行。
