# 商品上架工作台

先读「先读我.md」、「快团团自动上架系统说明.md」和 PRODUCT_EDITORIAL.md。Antigravity 入口见「反重力接入.md」。
Windows（WorkBuddy / PowerShell）调用 `.\scripts\ecommerce-local.cmd` 与 `.\scripts\ktt-auto.cmd`（中文与表情参数务必通过 UTF-8 JSON 文件 `--input "C:\绝对路径\req.json"` 传入）。
收到多文件夹素材时，先逐张查看原图拆分混放商品并确认价格，再生成小红书风痛点图文并运行 `ktt-auto` / `ktt-batch` 完成「商品库入库 → 图文填报 → 点击保存预览 → 刷新回读预览中」。
遇到平台身份验证自动暂停。正式发布、开团及修改在售商品价格或库存需单独授权。
