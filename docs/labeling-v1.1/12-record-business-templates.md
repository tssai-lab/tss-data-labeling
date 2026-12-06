# 客户信息与人员任职关系共享模板

两个模板已接入平台共享业务模板管理，数据库迁移为 `V46__seed_record_business_templates.sql`。本轮只交付源码，未执行迁移或验收。

| 模板 | 插件绑定 | 使用方式 |
|---|---|---|
| 客户信息识别 | structured-entity-extraction@1.0.0 | 结构化设置中选择“文本实体抽取（兼容）”，再应用模板 |
| 人员任职关系 | semi-structured-relation-annotation@1.0.0 | 半结构化设置中应用模板，标记人员→任职于→组织 |

## 共享管理与项目草稿

需求方通过 `GET /api/labeling/v1/business-templates?taskType=...` 查看启用模板；管理员通过 `GET/POST /api/labeling/v1/admin/business-templates` 和 `PUT /api/labeling/v1/admin/business-templates/{id}` 维护。更新携带 `baseRevision`，复制使用新增接口。

前端按任务类型、插件 ID 和版本过滤模板。应用仅复制配置到项目草稿；有未保存修改时提示替换。管理员可编辑名称、标签、说明、完成要求及启用状态，并在弹窗中试标。保存项目规范后生成新版本，已发布任务继续绑定原冻结规范。

V46 使用固定 UUID，仅插入缺失记录，不覆盖已有模板及管理员修改。V44 与 V45 保持原内容；V45 建表，V46 补充这两个模板。前端不维护第二套静态可选模板。

## 插件与结果契约

客户信息模板的 `labels` 与 `editorConfig.entityLabels` 均为客户姓名、公司名称、联系地址、联系电话、电子邮箱。标注的是文本片段，不是整列映射或整行分类。结果使用 `structured-entity-result@1.0.0`，规范请求使用 `structured-entity-result-v1`。

人员任职关系的 `labels` 保存关系类型，`entityLabels` 保存人员和组织类型。可使用字段端点或已标记实体，方向为人员到组织。仅依据原文明确事实，不从名称共同出现推断任职。插件验证路径、标签和端点合法性，不自动判定任职事实。

模板 ID 与插件 ID 是不同概念。模板应用不改变当前插件绑定；范围标注项目须明确选择实体抽取规范，不自动转换历史范围结果。实体偏移使用 UTF-16 `[start,end)`，保留中文和 emoji 的正确位置。

## 版本化样例

`examples/record-data/business-templates/` 中保留两份 JSON 定义、CSV/JSONL 合成样本与 `expected/` 参考结果，作为迁移种子的来源和后端工作流测试夹具。它们不会由前端直接加载。

全部样本均为合成数据。参考文件的 `recordId` 是业务键，不是平台 `sampleId`；实际提交使用授权样本接口返回的样本 ID、输入哈希和草稿修订号。导出沿用实体与关系插件已有格式，保留原始文件和来源。

`RecordBusinessTemplateIntegrationTest` 与两侧新增的 `RecordWorkflowIntegrationTest` 场景均保留。本轮没有执行测试、构建或浏览器验证，不能据此声称功能已验收。
