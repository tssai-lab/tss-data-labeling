# 本地源码整合交付（未验证）

本次将 GitHub `backend` 提交 `c684b53f44407ada9426b1e9cbc501ac26d4947d` 的增量源码，与基于 `078144a2dd0b9aa56d63515bada79be3123fe219` 的本地标注平台改动做三方合并，保留双方功能。

直接 Git 拉取网络失败，改用已连接的 GitHub 工具读取提交对应文件。工作区源码已合并；Git HEAD 仍为原基线，所有整合改动保持未提交。未 push、未部署、未生成补丁交付包。

保留远端取消确认、历史参考、图像预览导入、空结果与统一导出契约；保留本地记录编辑器注册、范围标注、原文映射、共享业务模板及统一发布／重标接口。在线 Worker 的插件版本匹配与重标参考能力要求同时保留。

数据库文件：远端 `V44__support_review_confirmation_cancellation.sql` 原样保留；本地模板／重标迁移改为 `V45__business_templates_and_rework_publication.sql`。本机此前执行过内容不同的本地旧 V44，迁移历史尚待单独对齐。本次不执行迁移、repair、数据库修改或服务重启，不能直接以当前源码启动后端并假定迁移兼容。

备份位于仓库外：`D:\code\GitHub\labeling-localdev\backups\source-merge-20261206-131621`。详细记录位于配套前端 `docs/source-integration-20261206.md`。

按要求，本次不运行测试、类型检查、构建或浏览器验证。旧测试报告不代表本次合并结果已验证。未下载训练平台依赖。
