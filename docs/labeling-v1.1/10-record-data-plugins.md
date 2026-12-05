# 结构化与半结构化数据插件

> 2026-12-05 源码复核：结构化实体抽取与半结构化关系标注已具备平台自己的大类插件、标注方式插件、前端编辑器和 Python 记录适配器；不使用 Label Studio XML、编辑器或 Task API。这里说明当前源码契约；最近本地验证和跳过场景见 [状态清单](09-status.md)，不代表 CI、真实模型或生产验收。

更新：2026-12-05。结构化支持 CSV/XLSX/Parquet，并在字段或文本跨度上抽取人物、组织、地点、产品等实体；半结构化支持 JSON/JSONL/XML/YAML，并标注字段或实体之间的关系。两类任务使用独立的平台结果格式与编辑器。旧数据库记录保留原值；不会将历史 Label Studio 规范或旧输入行伪装成新契约。

## 插件契约

| 类型 | 插件 ID@版本 | 编辑器键 | 输入 / 结果格式 |
|---|---|---|---|
| STRUCTURED | structured-entity-extraction@1.0.0 | structured-entity-extraction-editor | structured-record-input-v1 / structured-entity-result-v1 |
| SEMI_STRUCTURED | semi-structured-relation-annotation@1.0.0 | semi-structured-relation-annotation-editor | semi-structured-document-input-v1 / semi-structured-relation-result-v1 |

数据大类也独立注册：`structured@1.0.0` 和 `semi-structured@1.0.0`。前端按冻结的 `editorKey` 加载实体抽取或关系标注编辑器；后端由 `BuiltInPlugins` 注册相同版本的可信插件。项目、权限、任务领取、草稿、审核和成果继续走平台公共流程；插件处理自己的输入解析、结果校验和导出。

结构化插件在表格记录/字段中标注实体类型，默认可配置人物、组织、地点、产品等实体类别。半结构化插件以 JSON/XML/YAML 树和原文为输入，建立实体或字段节点之间的有向关系，并使用独立关系标签。两个插件共用平台任务流，但不共用结果 Schema。插件代码随平台构建发布，不执行用户上传的脚本。当前有平台 AI 执行基础设施；这两种新结果格式是否有可用 AI 模型，仍以实际注册的模型能力为准，不能据此推断已接入。

## 导入规则与操作

1. 在“我的项目 → 创建项目”选择“结构化数据标注”或“半结构化数据标注”。
2. 在数据管理中上传 ZIP。表格可包含 CSV/XLSX/Parquet，文档可包含 JSON/JSONL/XML/YAML/YML。
3. 解析完成后查看错误报告，预览前 100 条记录。有效记录生成独立样本，错误行不生成样本；错误报告包含源文件及行号。不要把已报错的行数当作成功数。
4. 在标注设置中填写标签（每行 `标识|名称`）、说明、JSON Schema 与可选字段映射，保存为新规范版本。
5. 发布人工任务。结构化样本中选择文本跨度或字段并赋实体类型；半结构化样本中选择字段/节点作为关系两端，再选择关系类型。
6. 保存每条记录，再提交完整任务包。需求方核查后固定成果，选择插件导出格式并下载 ZIP。

格式约定：

- CSV 为 UTF-8，自动识别逗号、分号和制表符。表头非空且唯一，必须每行列数一致。保留文本原值，包括 `001`、空字符串与 `0`，不推断数字，以免破坏主键；数值字符串可用 Schema 的 pattern 校验。
- XLSX 按各工作表逐行导入，首行为表头，保留空值、零值和负数。公式行报错，要求先转静态值；不执行公式或外部链接。日期/时间以可交换的字符串表示。
- Parquet 按行导入，保留字段、空值及数值；不支持 JSON 无法表达的二进制值，错误文件会报告原因。
- JSON 对象或标量生成一条记录；顶层数组按元素拆分。JSONL 每个非空行一条记录，坏行单独报告；不允许重复键或非有限数值。
- YAML 多文档按文档拆分；使用安全加载器，拒绝重复键、对象构造、锚点及别名。
- XML 每个文件一条文档；树映射包含 `tag/attributes/text/tail/children`，保留原始 XML 文本。禁止 DTD、实体和外部资源。
- 每批最多 10,000 条记录、解析后规范数据总量最多 64 MiB；原归档还受统一 ZIP 展开和文件大小限制。单条节点最多 20,000、嵌套最多 64 层、单个文本值最多 1 Mi 字符。大数据集应分批导入。

示例数据与完整操作脚本见 `examples/record-data/README.md`。

## 规范与服务端校验

`POST /api/labeling/v1/projects/{projectId}/spec-versions`：

```json
{
  "taskType": "SEMI_STRUCTURED",
  "templateId": "semi-structured-relation-annotation",
  "templateVersion": "1.0.0",
  "schemaVersion": "semi-structured-relation-result-v1",
  "labels": [{"id":"works_for","name":"任职于"},{"id":"located_in","name":"位于"}],
  "instructions": "识别文档中的实体或字段，并标出它们之间的关系。",
  "editorConfig": {
    "entityLabels": [
      {"id":"person","name":"人物"},
      {"id":"organization","name":"组织"},
      {"id":"location","name":"地点"},
      {"id":"product","name":"产品"}
    ],
    "relationLabels": [
      {"id":"works_for","name":"任职于"},
      {"id":"located_in","name":"位于"}
    ],
    "schema": {"type":"object","properties":{"customer":{"type":"object"}}},
    "blockOnErrors": false
  }
}
```

Schema 使用 JSON Schema Draft 2020-12；仅允许本地 `$ref`/`$dynamicRef`，不下载外部 Schema。字段映射是校验字段名到源数据 JSON Pointer 的映射，只影响校验投影，不修改源值和标注路径。`{}` 表示不加规则。默认校验有问题时需填写问题说明方可完成；开启严格模式后有校验错误的记录禁止完成。系统不自动修正源数据。

新增只读校验接口：

- Owner：`GET /projects/{projectId}/samples/{sampleId}/record-validation?specVersionId=...`
- 标注员：`GET /assignments/{assignmentId}/samples/{sampleId}/record-validation`

均返回 `issues: [{path,message}]`。前者验证项目所有权及规范归属，后者使用领取时的冻结规范。映射后的问题路径指向校验投影，原始节点标注仍使用原路径。

输入沿用样本授权的 `/data` 接口：返回 `sampleId/inputHash/inputFormat/schemaId/sourcePath/sourceRow/record`，可选 `sheet/raw/columns`。来源还包含原文件资源标识与 SHA-256。

草稿保存仍为 `PUT /assignments/{assignmentId}/drafts/{sampleId}`，请求包含 `baseRevision/inputHash/explicitDone/resultFormat/result`。结果示例：

```json
{
  "schemaVersion":"1.0.0",
  "entities":[
    {"id":"e1","path":"/customer/name","start":0,"end":4,"labelId":"person"},
    {"id":"e2","path":"/customer/company","start":0,"end":6,"labelId":"organization"}
  ],
  "relations":[{"id":"r1","from":"e1","to":"e2","labelId":"works_for"}],
  "notes":""
}
```

路径使用 RFC 6901 JSON Pointer（根节点为空，`~` 转义 `~0`，`/` 转义 `~1`）。实体范围为 UTF-16 码元、左闭右开，与浏览器文本选择一致，不能截断代理对。关系 `from/to` 必须指向本结果内已存在的不同实体；关系也使用规范标签。结构化结果保存实体抽取标记；半结构化结果保存实体/字段节点及关系，不把它们混成旧的通用分类结果。

服务端在保存、提交、审核修订时重新验证标签、路径、实体边界、关系及完成条件。空对象只可作为未完成草稿；完成结果必须有整条记录标签。每种标注列表最多 1,000 项，备注最多 10,000 字符。校验失败返回 422，CAS 冲突返回 409。

## 导出与原始数据回读

| 类型 | 导出格式 |
|---|---|
| 结构化 | structured-csv-zip、structured-jsonl-zip、structured-parquet-zip |
| 半结构化 | documents-jsonl-sidecar-zip |

仍使用 `/final-snapshots/{id}/plugin-export-formats`、`POST /projects/{id}/exports`、`GET /exports/{id}`、`GET /exports/{id}/download`。

- 结构化保留原列顺序及值，追加 `label/annotator/reviewer/updated_at/sampleId/annotations`。遇到同名原列时为新增列加 `_`，实际名称写在 `annotation-columns.json` 中。CSV 对公式前缀作转义；JSONL 和侧车保留原值。Parquet 只有混合类型列使用 JSON 字符串编码，并在该列元数据声明 `tss.encoding=json`，消费者据此解码。
- 半结构化包含 `documents.jsonl`、`annotations.jsonl` 和原始来源文件 `original-{资源ID}.{扩展名}`。侧车的 `source.originalArchivePath` 指向原文件，`sourceHash` 为原文件 SHA-256，`annotations` 记录节点/实体/关系，`sampleId/inputHash/sourceRow` 用于回读匹配。JSON 数组拆分记录共享同一原文件，保留其完整字节与排版。
- 所有类型的 `annotations.jsonl` 都包含原始记录、标注、规范、来源和审核信息，ZIP `manifest.json` 列出文件摘要与大小。平台继续提供下载 ZIP 的 SHA-256。
- 新增 V28 在成果条目中冻结 annotator/reviewer/updated_at；后续审核变化不会改写旧成果。历史成果该字段为 NULL，不猜测补写。
- 沿用单次导出 64 MiB 限制，过大时需缩小成果范围。

## 发布与验证

前后端分别发布，先确认前端编辑器键、后端模板 ID/版本和 Schema 一致。记录数据通过独立目录 `record-data-adapter/record_worker.py` 执行；release bundle 和部署 workflow 需将该目录随服务打包。不要把记录输入格式写成 `label-studio-task-v1`。旧数据库记录原样保留，历史规范的删除/兼容须使用单独的版本迁移，不在本次把结果内容改写成新格式。

后端源码包含两个插件、授权输入、规范校验、结果契约与专用适配进程；前端源码包含大类/模板注册及两个专用编辑器。测试和真实数据验收状态查看 [状态清单](09-status.md)；本次只更新文档，没有重跑测试。

本地验证与 GitHub CI/目标服务器部署分别记录；本地通过不代表线上已经具备新入口。音频、视频和点云未在该文档一期数据范围内，本次未新增这些插件。

## 当前通用核查与成果交互

实体和关系结果同样遵循冻结规范的空结果规则、按包明确完成提交和单样本唯一确认。当前人工确认结果可填写原因后取消，修订与待修正也要求原因；记录显示操作人及前后变化，原始提交不被覆盖。历史人工结果按旧规范只读展示，不预填新一轮草稿。

成果页面不再要求按规范选范围，保存项目所有已确认样本。跨规范时按规范分组导出，实体/关系标签在本规范内解释，保留原记录或原文档及标注侧车、来源字段与 manifest；固定成果不随后续取消确认或重标改变。
