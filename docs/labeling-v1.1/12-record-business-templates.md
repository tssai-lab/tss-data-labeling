# 客户信息与人员任职关系业务模板交接

本次交付范围是静态模板配置、合成数据样例、参考结果和后端兼容性测试。适配基线为 backend `7e679ec`、frontend `46ae617`。页面接入由前端负责人完成，新增文件不会自动注册网站上的模板卡片。

## 模板和插件

| 业务模板 | 模板 ID / 版本 | 已有标注插件 | 数据大类 |
|---|---|---|---|
| 客户信息识别 | customer-information / 1.0.0 | structured-entity-extraction@1.0.0 | structured |
| 人员任职关系 | person-employment / 1.0.0 | semi-structured-relation-annotation@1.0.0 | semi-structured |

模板文件位于 `examples/record-data/business-templates/`。其中 `formatVersion`、`businessTemplateId`、`businessTemplateVersion`、`name`、`description`、`categoryId`、`pluginId`、`pluginVersion` 是静态交接元数据；当前 Java API 不提供业务模板资源管理，也不会自动保存该元数据。

`specification` 是可提交给现有 `POST /api/labeling/v1/projects/{projectId}/spec-versions` 的请求体。不要把整个模板文件当作该接口的请求体，也不要把业务模板 ID 填入 API 的 `templateId`。API 的 `templateId` / `templateVersion` 仍然是标注插件 ID / 版本。

本次没有新增插件、Java 生产接口、数据库迁移或模板加载服务；仍使用 JSON 配置和平台原生编辑器，不使用 XML。

## 客户信息识别

预设实体类别：客户姓名、公司名称、联系地址、联系电话、电子邮箱。

用户在 CSV/XLSX/Parquet 记录的文本字段中选择实体片段，例如在 `contact_text` 中圈选“张三”，标记为“客户姓名”。这是一种文本实体抽取任务，不是自动把整列映射成客户表，也不把每行强制分类。

模板的 `specification.labels` 与 `specification.editorConfig.entityLabels` 保持一致，均为上述实体类别。结果中的 `schemaVersion` 使用 `structured-entity-result@1.0.0`，不要误用规范请求的 `structured-entity-result-v1`。

## 人员任职关系

预设实体类别为“人员、组织”；预设关系类别为“任职于”。关系方向是人员到组织。

两种现有编辑方式都可以使用：

1. 直接将 `/person/name` 字段连接到 `/organization/name` 字段，关系为 `works_for`。
2. 在文本字段中标记人员、组织实体，再将人员实体连接到组织实体。

`specification.labels` 保存关系类别；`editorConfig.entityLabels` 保存实体类别。不要把这两个集合互换或合并成一个集合。该模板不会新增任职事实识别算法；原生插件检查标签、位置、路径和端点合法性，关系方向及事实依据由标注员按说明判断，不能声称配置已经自动校验任职事实。

## 前端负责人需要修改的内容

建议新增 `src/pages/labeling/recordBusinessPresets.ts` 或同等的可信本地模板模块，将两份 JSON 转成前端可导入的配置。随后修改现有 `src/pages/labeling/RecordDataSpecSettings.tsx`：

1. 在实体类型设置前展示“业务模板（可选）”。只展示与项目当前插件 ID 和版本相匹配的模板，同时核对 `taskType` 与大类；不能只按名字或只按大类筛选。
2. 应用前，如当前配置有未保存修改，应确认是否覆盖。只修改页面草稿状态，不自动调用保存接口。
3. 使用独立副本，避免编辑标签时污染公共预设数组。
4. 应用时设置实体标签、关系标签、标注说明和空结果策略；保持项目和选中规范的插件绑定不变。
5. 用户仍可修改标签和说明，并可不使用业务模板自行配置。保持现有保存按钮、未保存提醒和相同配置不重复保存逻辑。
6. 点击“保存为新规范版本”时继续使用现有 API。已发布任务使用原规范版本，模板更新不得覆盖已冻结配置。

现有页面状态的映射示意如下。这是接入说明，不是本次已写入前端的代码：

```ts
const spec = structuredClone(selectedTemplate.specification);
// 此处先完成所选模板与项目/规范的插件 ID、版本和 taskType 校验。
setEntities(spec.editorConfig.entityLabels.map((label) => ({ ...label })));
if (!structured) setRelations(spec.labels.map((label) => ({ ...label })));
setInstructions(spec.instructions);
setAllowEmpty(spec.editorConfig.completion.allowEmpty);
dirty.current = true;
```

结构化页面的 `labels` 本来就来自 `entities`，不需要再把关系标签写到结构化页面。本预设保留当前 `configVersion=1`、空的可选校验映射以及 `completion.allowEmpty=false`。如果要支持无目标样本，由负责人在页面中显式开启空结果完成；不应为不存在的实体或关系编造标签。

## 可复用的 API

- 创建项目：`POST /api/labeling/v1/projects`，按已有插件填写 `taskType/templateId/templateVersion`。
- 导入：既有 ZIP 上传、分片和完成接口；完成上传接口不接收 JSON 请求体。
- 应用后的规范保存：`POST /api/labeling/v1/projects/{projectId}/spec-versions`，请求体取模板中的 `specification`，或用户调整后的等价配置。
- 人工标注、审核：使用现有领取、草稿、明确完成、提交和审核接口。
- 一键交付：`POST /api/labeling/v1/projects/{projectId}/deliveries`。客户信息示例使用 `structured-jsonl-zip`；任职关系示例使用 `documents-jsonl-sidecar-zip`。

这里没有新增 `/business-templates` API。若后续需要后台维护、跨项目共享和模板来源追溯，再设计独立业务模板资源与版本。

## 样例与参考答案

所有样本都是合成演示数据，姓名、公司、地址和联系方式不代表真实客户。

- `samples/customer-information.csv`：2 条记录，每条有 5 种客户信息实体。
- `samples/person-employment.jsonl`：2 条记录，明确陈述任职事实。
- `expected/customer-information.results.json`：两条客户信息的参考结果。
- `expected/person-employment.results.json`：一条使用字段端点，一条使用实体端点。

参考文件中的 `recordId` 是样例业务键，不是平台 `sampleId`。浏览器应以输入 API 返回的 `sampleId`、`inputHash` 和草稿修订号提交，不能把参考答案整个文件提交给草稿接口。`start/end` 是 UTF-16 编码单元偏移，区间为 `[start,end)`；第二条样本包含 emoji，用来验证偏移不能简单按 Python 字符数计算。

将每个样例文件分别打成 ZIP 后导入对应大类和插件。交付包另附两个已打好的导入 ZIP，它们是演示材料，不需要作为生产后端资源上传。

## 后端验证

新增 `RecordBusinessTemplateIntegrationTest`。该测试读取仓库中的两份模板和样例，验证：

- 模板沿用已注册插件，并没有把业务模板当作新插件；跨插件绑定返回 422。
- 创建项目、导入数据、保存规范、实体/关系标签与说明回读。
- 未允许空结果时不能直接完成；未知标签不能提交。
- 两种模板均可发布、领取、标注、提交、审核、一键交付。
- 导出原文件字节、参考标注、样本数量与插件版本一致。

该测试与现有记录流程测试一样，通过 `record.test.python` 启用，需要已有记录解析依赖；使用测试身份服务和临时 PostgreSQL，不连接业务数据库。应从 `labeling-service` 目录执行：

```powershell
$env:PYTHONIOENCODING = 'utf-8'
$env:PYTHONUTF8 = '1'
# 将下面路径改为已安装记录解析依赖的 Python 可执行文件。
mvn '-Drecord.test.python=C:\path\to\python.exe' '-Dtest=RecordBusinessTemplateIntegrationTest,RecordWorkflowIntegrationTest,TaskPluginRegistryTest' test
```

不能把缺少 Python 时整类跳过，记成测试通过。仅有本次后端测试通过，也不等于两个模板卡片已经在网站上出现；前端仍须按上述步骤接入并验收。

## GitHub 网页交付清单

按原路径提交以下 8 个新增文件：

```text
examples/record-data/business-templates/customer-information.v1.json
examples/record-data/business-templates/person-employment.v1.json
examples/record-data/business-templates/samples/customer-information.csv
examples/record-data/business-templates/samples/person-employment.jsonl
examples/record-data/business-templates/expected/customer-information.results.json
examples/record-data/business-templates/expected/person-employment.results.json
labeling-service/src/test/java/com/tss/labeling/imports/RecordBusinessTemplateIntegrationTest.java
docs/labeling-v1.1/12-record-business-templates.md
```

以最新 `backend` 为基线，在自己的工作分支上传，再由网页创建功能 PR 合入 `backend`。保留目录结构，不要将这些文件平铺到仓库根目录。本次无需上传 `target`、JAR、虚拟环境、测试数据库或整份旧解析器，也不需要为内置预设部署新的 Java 生产逻辑。

前端负责人收到模板后，在 `frontend` 分支完成本地模板模块和页面接入并发布。GitHub 上传本身不会把文件自动加载到网站。
