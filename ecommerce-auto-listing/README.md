# ecommerce-auto-listing

标准化电商自动上架技能包。统一 CLI 入口，跨 WorkBuddy / Codex 使用。

## 快速开始

```bash
bash scripts/install.sh
python3 scripts/check_environment.py
python3 scripts/run.py list-platforms
python3 scripts/run.py inspect --platform douyin
python3 scripts/run.py submit --platform douyin --folder <商品目录> --mode dry-run
```

## 目录结构

```
ecommerce-auto-listing/
├── SKILL.md                  # 技能定义（Agent Skills 规范）
├── README.md
├── scripts/
│   ├── run.py                # 统一 CLI 入口
│   ├── install.sh            # macOS 安装脚本
│   └── check_environment.py  # 环境检查
├── core/                     # 核心模块（宿主无关）
│   ├── product_parser.py     # 商品素材读取 + 标准化
│   ├── browser.py            # 浏览器抽象接口
│   ├── uploader.py           # 图片/视频上传
│   ├── validator.py          # 发布前校验
│   └── task_manager.py       # 批量/续传/重试/防重复
├── platforms/                # 平台适配器（相互独立）
│   ├── douyin.py             # 抖店
│   ├── kuaituantuan.py       # 快团团
│   ├── jushuitan.py          # 聚水潭（待实现）
│   ├── yxlz.py               # 优享丽州（自动上架）
│   └── registry.py           # 平台注册表
├── adapters/                 # 宿主适配器
│   ├── codex.py
│   └── workbuddy.py
├── config/
│   ├── settings.yaml         # 运行配置
│   └── field_mapping.yaml    # 字段映射（已验证定位规则）
├── references/
│   ├── workflow.md           # 工作流说明
│   └── troubleshooting.md    # 故障排查
├── assets/
│   └── product_template.xlsx # 商品数据模板
├── tests/
├── requirements.txt
└── .env.example
```

## 平台能力

- 抖店：单 SKU 服装→女装→棉衣 草稿（已验证）
- 快团团：商品库入库 + 团购图文（已验证）
- 聚水潭：待实现
- 优享丽州：会话绑定 + 自动上架（已验证，单 SKU 单产品图）

## 三种模式

`dry-run`（模拟）/ `draft`（草稿）/ `publish`（正式，需授权）。

详见 `references/workflow.md`。
