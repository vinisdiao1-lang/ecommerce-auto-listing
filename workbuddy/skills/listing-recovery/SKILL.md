---
name: listing-recovery
display_name: 商品任务恢复
display_name_en: Listing Recovery
description: 查询商品工作台任务、定位生成或草稿异常、基于共享任务记录恢复原执行。用于断点、登录异常、重复拦截和未知结果后的核对。
description_zh: 先查任务证据，再按原 ID 和原素材恢复。
description_en: Diagnose and resume existing ecommerce jobs using their original task identities.
version: "1.0.0"
author: Ecommerce Workflow
examples_zh:
  - "检查面板这条失败任务并从原任务恢复"
  - "抖店保存时超时，先查有无草稿"
---

# 商品任务恢复

先用 `status` 或 `task-show` 读取共享记录。本机程序执行失败时再调用 `doctor`。命令缺失时，在项目根目录使用 `./scripts/ecommerce-local.cmd`。按面板任务 `id` 查同一任务，沿用原店铺、商品、素材指纹和出图请求。

返回 JSON 的任务状态、素材位置、异常原因和实际回读证据用于判断能否恢复。仅在阻塞原因确实已经解决、且不会重复付费或创建商品时，用 `task-resume` 传原 `id`。已核验的记录直接汇报原草稿。平台保存结果不明时先走只读草稿核对，图片生成提交结果不明时沿用原请求身份查询。遇到验证码、风控或身份授权，由用户在原空间处理。

浏览器或店铺锁占用时查询已有执行状态，避免在另一窗口改表单。不要并发提交同一商品、绕过锁、删除运行记录、重放不确定的写操作，或将恢复视为正式发布、开团和调价授权。恢复结果以共享状态及平台证据为准。

示例：

```bash
./scripts/ecommerce-local.cmd task-show --agent workbuddy --input - <<'JSON'
{"id":"00000000-0000-4000-8000-000000000000"}
JSON
```
