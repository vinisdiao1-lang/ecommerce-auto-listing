---
name: listing-validation
display_name: 商品草稿验收
display_name_en: Listing Validation
description: 只读或模拟检验共享素材、数据库、浏览器流程和实际待提交草稿。适用于发布前检查及 WorkBuddy 兼容性验收。
description_zh: 以程序输出和草稿箱回读验证商品，汇报未核验项。
description_en: Validate the local workflow and verify a pending merchant draft using readback evidence.
version: "1.0.0"
author: Ecommerce Workflow
examples_zh:
  - "用模拟页面验收 WorkBuddy 的浏览器填写和上传"
  - "回读这个抖店草稿编号，确认仍待提交"
---

# 商品草稿验收

本地模拟验收直接调用 `./scripts/ecommerce-local.cmd acceptance --agent workbuddy`。这一个固定命令同时检查依赖和表单回读。仅当命令失败需要排查时使用 `doctor`。不要给固定命令追加重定向或备用命令。验收默认走本机模拟，不改商家数据。

`acceptance` 接收可选 `folder` 和 `browser:true`，使用授权测试素材和本地模拟页面验证现有程序。省略 `folder` 使用项目可用的本地演示路径。记录实际测试状态、步骤和耗时。报告中分开列明模拟网页、真实平台回读与未验证项。Token 或成功率只在有宿主测量证据时列出。

真实抖店草稿可用 `draft-readback`，传 `remoteId` 及可选 `shop`、`space`、`page`。核对实际草稿 ID、店铺、SKU 与「待提交」证据。页面变更、会话失效、验证码、回读错误时暂停，保留原任务和失败记录。测试只读或模拟。测试结果不能作为正式发布或开团的授权。

示例：

```bash
./scripts/ecommerce-local.cmd acceptance --agent workbuddy --input - <<'JSON'
{"browser":true}
JSON
```
