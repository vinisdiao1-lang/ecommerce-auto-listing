---
name: douyin-automation
display_name: 抖店草稿操作
display_name_en: Douyin Draft Automation
description: 调用项目已验证的抖店浏览器流程，处理单 SKU 棉衣草稿、草稿防重和待提交状态回读。
description_zh: 调用现有抖店程序验证、保存和核对草稿。
description_en: Validate, save and verify supported Douyin listing drafts with the shared adapter.
version: "1.0.0"
author: Ecommerce Workflow
examples_zh:
  - "检查这件棉衣能不能走自动抖店草稿"
  - "保存这个商品的抖店草稿，完成后回读"
---

# 抖店草稿操作

在项目根目录使用 `./scripts/ecommerce-local.cmd`。连接失败时才执行 `doctor` 核对 Node.js 与 ego-browser。沿用已授权的 ego(lite) 会话；未绑定时先问清目标店铺、空间和页签。不要迁移或导出登录凭据。

`draft` 接收 `folder`、`platform:"doudian"`、可选 `kind:"source"|"prepared"`，以及可选的 `shop`、`space`、`page`。缺省会话参数沿用工作台配置。先校验清单、类目、主图、详情图和 SKU。用户要求保存时才传 `execute:true`。程序处理店铺与商品锁、防重复和浏览器字段填写。当前验证路径是「服装 → 女装 → 棉衣」且为一条 SKU；未知类目或规格表单交给人工核对。

只有草稿回读 JSON 确认相同店铺与商品、返回草稿 ID 且状态为待提交才算平台完成。重复任务报告原草稿，不重新创建。登录、验证码、风控、页面差异或中途失败时保持原任务，调用 `inspect` 或 `draft-readback` 确认平台状态，勿盲目重试。正式发布、改变已存在商品价格或库存需要逐件授权。

示例（只校验）：

```bash
./scripts/ecommerce-local.cmd draft --agent workbuddy --input - <<'JSON'
{"platform":"doudian","folder":"/绝对路径/商品","kind":"prepared"}
JSON
```
