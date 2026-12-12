# 统一前端自动部署

工作流：`.github/workflows/labeling-frontend-deploy.yml`。

## 触发与构建

- 面向 `frontend` 的 PR 执行 `build` 检查：使用 Node.js 20、`npm ci` 和 `npm run build`，确认 `dist/index.html` 存在。
- 只有仓库 `tssai-lab/tss-data-labeling` 的 `frontend` 分支允许执行 `deploy`，并保留 `labeling-production` 环境原有的审批和凭据配置。
- `deploy` 依赖 `build` 成功，在独立任务中检出同一提交，校验 `HEAD` 等于 `GITHUB_SHA`，再使用同一锁文件重新安装依赖并构建。
- 两个任务不通过 `upload-artifact`／`download-artifact` 传递文件。部署直接使用当前任务生成的 `dist/`，不受 Actions 构建产物存储配额影响。代价是正式发布会执行两次前端构建。
- 发布前再次核对远端分支最新提交，避免较旧的运行覆盖更新版本。构建或校验失败会中止部署，不以跳过错误的方式继续。

## 上传、切换与回退

1. 通过 SSH 连接已配置的服务器，检查 `/var/www/index.html` 存在。
2. 使用 rsync 上传资源并保留权限设置：目录 755、文件 644；先上传资源，保留旧资源，不删除服务器文件夹。
3. 将新入口暂存到 `/var/tmp/`，调用现有 `scripts/deploy-labeling-frontend.sh` 校验 SHA-256 后原子切换入口。
4. 继续检查 80 与 8001 两个入口的首页摘要，以及 8001 标注 API 的未登录响应；入口检查失败时恢复上一版 `index.html`。
5. 成功后将提交号记录到 `/var/lib/tss-labeling-frontend.revision` 和 Actions 运行摘要。

此流程仅更新统一前端静态文件，不修改标注数据库、后端服务或项目数据。

## 配额报错后的操作

将工作流修改提交并合并到 `frontend`，查看新提交触发的运行。旧提交的 Re-run 仍使用其当时的工作流配置，不能应用本次修改。GitHub 上的旧产物占用不会因此自动释放。

本次调整仅覆盖统一前端工作流；标注后端正式部署工作流仍通过 Actions 产物传递发布包，需要单独处理其配额问题。
