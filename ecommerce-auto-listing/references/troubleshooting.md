# 故障排查

## 常见问题

### 1. `未找到工作台执行引擎 src/agent-cli.mjs`

原因：`ECOMMERCE_PROJECT_ROOT` 未设置或指向错误目录。

解决：
```bash
export ECOMMERCE_PROJECT_ROOT=/path/to/自动上架
```

### 2. `找不到 ego-browser`

原因：ego(lite) 未安装或不在 PATH。

解决：
- macOS：`brew install` 或从官方下载 ego lite，安装后确认 `ego-browser --version` 可用。
- 或设置 `EGO_BROWSER_CLI=/path/to/ego-browser`。

### 3. 平台 inspect 返回 `未确认登录` / `manual`

原因：登录态失效、验证码、风控等。

处理：
1. 打开 ego(lite)，确认目标店铺标签页已登录。
2. 若有验证码/手机号授权，在浏览器内人工完成。
3. 重新运行 `inspect` 或绑定脚本 `03-Connect-Shop.command`。

### 4. `MERCHANT_BROWSER_BUSY`

原因：同一项目已有浏览器任务在运行。

处理：等待当前任务结束，或查询原任务状态（`task-show`）。

### 5. 保存草稿后按钮卡在 loading

原因：抖店/快团团部分页面设计为 iframe 弹窗，直开独立标签页时 `goBack` 报错，但保存已成功。

处理：回到商品列表刷新确认是否已保存；勿重复点击保存。

### 6. 图片上传没反应

原因：`bootstrap-fileupload` 需首次点击 `[data-provides=fileupload]` 区域才初始化 change 绑定；或图片本身是随表单 multipart 提交（优享丽州）。

处理：先点击一次图片区域再选文件；或确认表单 `enctype=multipart/form-data` 直接随保存提交。

### 7. Node 输出含 `ExperimentalWarning` 噪音

原因：Node 22 的 `node:sqlite` 为实验特性。

处理：属正常现象，run.py 已过滤；不影响结果。

## 日志与结果

- Node 侧执行日志：项目 `.local/agent-runs.jsonl`
- 批次任务状态：项目 `.local/batch-tasks.sqlite`
- 平台绑定：项目 `.local/dashboard-platforms.json`

## 回滚

封装前备份位于项目 `.workbuddy/backup/pre-skill-packaging-*`，含 src/、scripts/、package.json、skills、平台绑定。
