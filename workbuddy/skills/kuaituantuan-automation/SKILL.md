---
name: kuaituantuan-automation
display_name: 快团团商品库与团购检查
display_name_en: Kuaituantuan Library Workflow
description: 使用已授权的快团团会话核查或保存商品库商品，并从商品库选择商品、进入普通团购，填写和回读活动标题、正文及图片。
description_zh: 保存并核对商品库产品，或检查普通团购表单。
description_en: Save and verify private library products or inspect a group form.
version: "1.1.0"
author: Ecommerce Workflow
examples_zh:
  - "检查快团团商品库和普通团购预览入口"
  - "看看快团团面板任务素材是否已生成"
---

# 快团团商品库与团购检查

在项目根目录使用 `./scripts/ecommerce-local.cmd`。连接出现问题时再用 `doctor` 检查运行环境。使用目标快团团授权会话，按实际店铺核对，不挪用抖店会话。

`inspect` 接收 `platform:"ktt"`、`surface:"library"|"group"`，以及可选的 `shop`、`space` 和 `page`。商品库路径用于核对表单，普通团购用于检查独立的「保存预览」和「发布」控件。团购预览保存后的回读仍待验证。收到扫码授权、待手动验证、页面变化或异常时报告状态和官方页面的实际提示。

查面板任务用 `task-show` 和原 `id`。只有已授权的主图、详情图可读才算素材准备完成。报告素材状态与平台状态，避免将前者算作发布或保存成功。正式开团及编辑已有商品需要逐件授权。遇到保存结果不明应回查原商品，不重复保存。验证码和手机号授权由用户在原浏览器页面处理。

示例：

```bash
./scripts/ecommerce-local.cmd inspect --agent workbuddy --input - <<'JSON'
{"platform":"ktt","surface":"group"}
JSON
```

明确要求将准备好的商品入快团团商品库时，调用 `./scripts/ecommerce-local.cmd ktt-library --agent workbuddy --input -`，传 `folder` 为已导入的主图和详情图目录、`execute:true`。省略 `execute:true` 只做本地校验。当前覆盖女装棉衣/棉服、一个颜色与 S/M/L 尺码 SKU。以 `library-verified` 和 `materialId` 为入库成功依据。

明确要求从已有商品继续编辑团购图文时，先按项目 `PRODUCT_EDITORIAL.md` 查看产品实拍和确认过的资料。开场写目标人群在真实场景下的选购顾虑，用自然语气和对应配图解释哪些已核实特点能回应顾虑，最后提供选购提示。可适当加贴合场景的表情。调用 `./scripts/ecommerce-local.cmd ktt-group --agent workbuddy --input -`，传商品库完整标题 `productTitle`、活动标题 `title`、`analysis:{features,scenario,unknowns}`、`opening`、`recommendation`、`tips`、按展示顺序排列的 `images` 本地绝对路径数组，并传 `execute:true`。省略执行参数时只校验素材。以 `group-editor-ready` 和已回读模块为编辑成功依据。编辑页仍待用户审核。
