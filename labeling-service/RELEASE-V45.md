# V45 标注工作台配套发布

本次后端增加共享业务模板、结构化范围结果、记录预览与文档原文映射接口，以及携带冻结参考的统一重标发布接口。前端应在该后端发布成功后更新。

## 数据库

- 原有迁移（包括 `V44__support_review_confirmation_cancellation.sql`）保持原样；新增 `V45__business_templates_and_rework_publication.sql`。
- V45 新建 `business_template` 并初始化共享模板，在选样与发布表追加用途及参考字段。默认用途为普通发布，旧请求继续兼容。
- 模板初始化只在迁移时运行，`ON CONFLICT DO NOTHING` 不覆盖管理员维护内容。规范与任务继续使用既有冻结快照。
- 部署沿用 `deploy-release.sh`：读取实际服务数据库连接，先停写并备份 labeling schema，再由新应用执行 Flyway。发布失败不自动降级数据库。
- 不得将 Windows 本地数据库迁移历史或应用账号带到服务器；服务器沿用现有身份服务、应用账号、迁移账号和持久化存储。

## 发布包与联调

发布包自动包含 `record-data-adapter/source_view.py` 及范围结果校验源码；继续使用已锁定的 Linux/Python 3.11 wheelhouse，不新增训练平台依赖。包内运行检查覆盖 XLSX/Parquet、范围结果和中文及 emoji 的原文路径映射。

`GET /api/labeling/v1/health/ready` 在检查实际应用数据库表及 V45 字段后返回：

```json
{"status":"UP","apiContract":"labeling-record-workbench-v1","databaseMigration":"45"}
```

后端部署脚本要求此契约通过才记录部署版本；前端部署脚本在替换入口前检查相同契约，避免新前端连接尚未升级的标注后端。业务接口继续通过现有 `/api/labeling/v1` 同源代理访问。

分别合并到 `backend` 与 `frontend`，使用既有 GitHub Actions 构建与 `labeling-production` 部署环境。先等待后端部署成功，再合并前端。保留现有 Actions 回归与发布边界检查。
