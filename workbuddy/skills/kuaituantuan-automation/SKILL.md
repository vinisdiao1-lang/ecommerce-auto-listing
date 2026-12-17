---
name: kuaituantuan-automation
display_name: 快团团多商品自动上架与保存预览
display_name_en: Kuaituantuan Auto Listing & Preview Workflow
description: 使用已授权的快团团会话批量完成多品类多 SKU 商品库入库回读、小红书风痛点图文填报、自动点击「保存预览」并刷新回读「预览中」（绝不自动发布），支持断点续传与防重复。
description_zh: 快团团多品类多 SKU 自动入库、小红书风图文排版与保存预览回读。
description_en: Multi-category multi-SKU Kuaituantuan product library, Xiaohongshu-style group copy, and Save Preview verification.
version: "2.0.0"
author: Ecommerce Workflow
examples_zh:
  - "把这几个图片文件夹批量上架到快团团并保存预览"
  - "帮我把新商品整理成小红书风图文并入快团团预览"
  - "查看快团团自动上架进度和商品库编号"
---

# 快团团多商品自动上架与保存预览（Windows WorkBuddy 适配版）

- **Windows（PowerShell）**：在项目根目录使用 `.\scripts\ktt-auto.cmd` 或 `.\scripts\ecommerce-local.cmd`。
- **macOS**：在项目根目录使用 `./scripts/ktt-auto.sh` 或 `./scripts/ecommerce-local.sh`。
- **Windows 中文/表情传参**：请将 JSON 保存为 UTF-8 文件后用 `--input "C:\绝对路径\req.json"` 传入，避免 PowerShell 管道编码问题。

## 一键自动上架命令（推荐）

```powershell
# 1. 从任意原始图片目录快速生成模板（Windows）
.\scripts\ktt-auto.cmd init "C:\Users\你\Desktop\商品图" --price 99 --colors 藏青色 --sizes S,M,L

# 2. 批量本地校验（dry-run，不操作浏览器，检查图片/SKU/违禁词/防重）
.\scripts\ktt-auto.cmd batch "C:\路径\products-queue\batch-dir" --dry-run

# 3. 执行单品或批量自动上架（入商品库 → 填小红书图文 → 点保存预览 → 刷新核验「预览中」）
.\scripts\ktt-auto.cmd run "C:\路径\products-queue\01-item"
.\scripts\ktt-auto.cmd batch "C:\路径\products-queue\batch-dir"

# 4. 查看所有已上架商品的 SPU、商品库编号 materialId 与预览状态
.\scripts\ktt-auto.cmd status
```

也可通过统一入口调用：
- 单品：`.\scripts\ecommerce-local.cmd ktt-auto --agent workbuddy --input "C:\绝对路径\auto-req.json"`（JSON 含 `folder`、`execute:true`、`savePreview:true`）
- 批量：`.\scripts\ecommerce-local.cmd ktt-batch --agent workbuddy --input "C:\绝对路径\batch-req.json"`（JSON 含 `batchDir`、`execute:true`、`savePreview:true`）

## 已验证的能力边界与自动适配特性

1. **多品类自动搜索与选中**：支持女装全系（毛衣/针织衫、棉衣/棉服、羽绒服、连衣裙、半身裙、外套、衬衫、T恤、卫衣、裤子、西装）、餐饮具（保温杯/保冷杯）、口腔护理（常规牙刷）及任意快团团完整类目路径（`categoryPath` + 可选 `categoryKeyword`）。表单内若存在选填的「检测报告图片」框，引擎会自动避开并精准上传至「*商品图片」区。
2. **多 SKU 自动展开与填表**：支持 0/1/2 维规格（单品、单维多色、双维颜色×尺码等，最多 50 条 SKU）；自动复用快团团生成的空白子规格框并显式失焦提交，动态核对表头（商品编码、团购价、库存）后逐行填写并重新打开 `修改` 页回读 `material_id` 和全部 SKU。
3. **跨平台图片规范化**：Windows 自动调用 `scripts\windows-image.ps1`（.NET `System.Drawing`），macOS 自动调用 `sips`，将大图与带特殊字符文件名的 PNG/JPG 转为清晰 1080px JPG（不改动原图）。
4. **小红书风痛点图文 + 合规拦截**：`group-copy.json` 支持多段交替 `blocks`（`{"kind":"text","value":"..."}` 与 `{"kind":"image","imageIndex":0}`），按 `PRODUCT_EDITORIAL.md` 紧扣场景痛点、自然使用表情符号、只写实拍可见事实，自动拦截绝对化/虚假口碑词。
5. **保存预览与回读（严禁自动发布）**：`savePreview: true` 时在逐块回读确认后点击 **「保存预览」**，跳转至 `/groups` 并刷新页面核验出现对应标题且状态为 **`预览中`**（返回 `preview-verified`）。正式点击 **「发布」** 必须由人工核对后手动操作或单独逐件授权。
6. **断点续传与防重复**：进度持久化在 `.local\listing.sqlite`（`ktt_auto_runs` 表）。已核验 `preview-verified` 的同指纹商品重跑会自动 `skipped-duplicate`；遇到验证码、手机号授权或风控会自动暂停并交还浏览器，处理后重跑同一命令无缝续跑。
