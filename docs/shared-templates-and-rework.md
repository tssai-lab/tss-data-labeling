# 共享业务模板与统一发布流程

## 使用入口

- 项目「标注设置」中的业务模板从标注服务读取。平台管理员可以新增、编辑、复制模板，并在编辑窗口取消「启用模板」来停用；其他需求方可以查看和应用已启用模板。
- 模板支持标签、标注说明、完成要求；半结构化另有实体类型与关系类型。编辑窗口可选择当前项目的样本试标，试标结果仅保存在窗口内。
- 应用模板会复制配置到项目草稿，仍需「保存为新规范版本」。修改共享模板不会更新已有项目规范或已发布任务。
- 核查中的「准备重标任务」进入与普通发布相同的三步：选择样本、配置任务、确认发布。重标范围来自本次核查，来源规范保持锁定；可取消或恢复这些样本的选择。
- 人工与 AI 均可接收上一轮结果作为参考。不支持参考的模型不可用于重标；人工与 AI 发布后分别产出结果。

## 实现入口

- `src/services/editorBinding.ts`：根据冻结模板版本解析编辑器；补齐缺失元数据，阻止不匹配的契约。
- `src/pages/labeling/BusinessTemplatePicker.tsx`：共享模板列表、管理弹窗与临时试标。
- `src/pages/labeling/ParallelPublish.tsx` 与 `publicationFlow.ts`：普通发布与重标共用的向导及参考类型。旧重标发布组件已移除。

标注服务新增业务模板查询及管理员维护接口，更新模板携带 `baseRevision`。`result-selections` 与 `publication-groups` 增加可选 `intent=PUBLISH|REWORK`，省略时保持普通发布行为。重标选样项携带 `{kind,id}` 参考，服务端冻结参考内容摘要，并在发布前复验。

数据库迁移为 `V45__business_templates_and_rework_publication.sql`，初始化现有业务模板，后续初始化不覆盖管理员修改。项目规范响应增加 `editorKey`、`inputFormat` 和 `resultFormat`，从冻结插件生成。

## 配套发布

先部署标注后端及 V45，再发布前端。前端发布脚本在替换网页入口前检查后端 `/api/labeling/v1/health/ready` 的 `apiContract=labeling-record-workbench-v1` 与 `databaseMigration>=45`；后端不满足时保留旧入口。

模板、数据库和上传目录由服务器现有标注服务管理。个人开发机配置、账号、数据库迁移历史和固定版快照不进入发布包。

交付使用现有 GitHub Actions 构建和部署门禁，不以旧的本地验证记录代替本次发布状态。
