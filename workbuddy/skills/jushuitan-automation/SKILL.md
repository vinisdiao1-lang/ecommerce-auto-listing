---
name: jushuitan-automation
display_name: 聚水潭流程检查
display_name_en: Jushuitan Workflow Check
description: 检查本地项目的聚水潭自动化覆盖范围，识别待验证的 ERP 商品创建、SKU 映射及授权步骤。
description_zh: 核对聚水潭流程与已验证能力，并报告接入缺口。
description_en: Inspect supported Jushuitan capabilities and report unmet prerequisites.
version: "1.0.0"
author: Ecommerce Workflow
examples_zh:
  - "检查聚水潭商品流程能否在 WorkBuddy 里执行"
---

# 聚水潭流程检查

在项目根目录使用 `./scripts/ecommerce-local.cmd`。本机运行失败时用 `doctor` 核对环境和项目路径。

用户提到聚水潭 ERP、SKU 映射或商品创建时，用 `inspect` 检查当前覆盖范围，请求为 `{"platform":"jushuitan"}`。如果还提供了素材目录，可独立运行 `material` 并传 `folder`，核对本地清单与商品图片。

当前共享项目尚未验证聚水潭的商品创建、SKU 写入或抖店跨平台联动。以检查 JSON 的真实能力和阻塞原因为结果。只读或本地数据成功仅代表该步通过。平台写入须先取得经验证的目标账号、业务流程及专用操作入口。不要以聚水潭网页可访问、其他平台成功或用户提供标题推断 ERP 操作成功。

示例：

```bash
./scripts/ecommerce-local.cmd inspect --agent workbuddy --input - <<'JSON'
{"platform":"jushuitan"}
JSON
```
