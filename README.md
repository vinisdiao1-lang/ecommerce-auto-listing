# 商品上架工作台（ecommerce-auto-listing）

自动化电商商品上架工作台。你只需提供商品图和基本信息，它就能自动完成商品素材整理、AI 出图、多平台批量上架，并在「发布」前交还人工确认。

## 能做什么

| 平台 | 状态 | 能力 |
| --- | --- | --- |
| 抖店（douyin） | ✅ 已验证 | 单 SKU 服装→女装→棉衣 草稿 |
| 快团团（kuaituantuan） | ✅ 已验证 | **多品类多 SKU 自动入库 + 小红书风图文 + 自动点击「保存预览」回读**（支持批量、断点续传、防重复） |
| 优享丽州（yxlz） | ✅ 已验证 | 会话绑定 + 自动上架 |
| 聚水潭（jushuitan） | ⏳ 待实现 | — |

配合「琳琅 AI」客户端，还能自动生成商品主图（1:1）和详情图（3:4）。

## 核心特性

- **多平台**：统一流程，平台适配器相互独立，易扩展
- **批量执行**：一次处理多个商品
- **断点续传**：任务状态持久化，中断可恢复
- **防重复**：spu+平台+店铺 唯一键 + 指纹校验
- **失败重试**：指数退避，自动重试
- **三种模式**：`dry-run`（模拟）/ `draft`（草稿）/ `publish`（正式，需授权）
- **安全设计**：正式发布、开团、改价需单独授权，不自动发布

## 快速开始（Windows）

> 需要 **Windows 10 22H2 及以上 Intel/AMD x64**，并联网。

1. 克隆或下载本仓库，解压到 C 盘用户目录
2. 双击 `01-Install.cmd` —— 自动下载 Node.js 运行时、联网安装依赖、初始化技能
3. 双击 `03-Connect-Shop.cmd` —— 选择平台、填店铺名、登录验证
4. 双击 `02-Start.cmd` —— 启动本地工作台
5. `04-Check.cmd` 自检
6. 批量快团团自动上架（入库 + 小红书图文 + 保存预览）：在 WorkBuddy 对话里直接发图片文件夹，或在 PowerShell 运行 `.\scripts\ktt-auto.cmd batch ".\products-queue"`（详见 [快团团自动上架系统说明](快团团自动上架系统说明.md)）

## 已有用户如何更新

> 更新**不会**影响 `.local/` 下的店铺绑定、浏览器登录态和历史任务数据。

- **如果你之前是用 `git clone` 安装的（推荐）**：
  - **Windows**：在项目目录打开终端运行 `git pull --ff-only`，然后双击 **`06-Update.cmd`**（自动同步依赖并把最新 WorkBuddy 技能更新到 `%USERPROFILE%\.workbuddy\skills\`）；更新完成后重启一次 WorkBuddy 即可。
  - **macOS**：运行 `git pull --ff-only && bash 06-Update.command`。
- **如果你之前是下载 ZIP 解压安装的**：
  1. 重新下载最新 ZIP 并解压覆盖代码文件（**保留原来的 `.local` 和 `.runtime` 文件夹不要删**）
  2. 双击 **`06-Update.cmd`**（或运行 `.\01-Install.cmd -NoApps`）重新同步依赖与 WorkBuddy 技能
  3. 重启 WorkBuddy，运行 `04-Check.cmd` 自检确认通过

详细说明见 [安装说明](先读我.md) 和 [快团团自动上架系统说明](快团团自动上架系统说明.md)。

## 目录结构

```
├── src/                        # Node 执行引擎（浏览器控制、平台适配）
│   ├── agent-cli.mjs           # 统一 CLI 入口
│   ├── ego-*.mjs               # 各平台浏览器自动化（抖店/快团团/优享丽州）
│   └── ...
├── ecommerce-auto-listing/     # 工程化技能包（Python 编排层）
│   ├── SKILL.md                # Agent Skills 规范定义
│   ├── core/                   # 商品解析、浏览器抽象、任务管理
│   ├── platforms/              # 平台适配器（douyin/ktt/yxlz/jushuitan）
│   └── scripts/run.py          # 统一 CLI
├── dashboard/                  # 本地工作台 Web 界面
├── scripts/                    # 安装/启动脚本（Windows + macOS）
├── 商品/                       # 商品素材示例
└── docs（各 .md 文件）          # 安装、产品分析、工作流说明
```

## 技术栈

- **Node.js 24+**（执行引擎，含 `node:sqlite` 状态持久化）
- **Python 3**（编排层，跨 Agent 兼容）
- **ego-browser**（浏览器自动化，店铺会话控制）
- **琳琅 AI / canvasai**（AI 商品图生成）

## 说明

- 本仓库为**源码仓库**，不含 Node 运行时和 npm 依赖，安装时联网获取
- 登录态、店铺绑定、商品素材等运行时数据在 `.local/`，已通过 `.gitignore` 排除
- 跨 Agent 使用（WorkBuddy / Codex）见 `ecommerce-auto-listing/references/workflow.md`

## License

[MIT](LICENSE) © 2026 vinisdiao1-lang
