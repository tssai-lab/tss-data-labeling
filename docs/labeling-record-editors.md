# 结构化、半结构化标注与公共发布流程

## 使用

- 结构化输入支持 CSV、XLSX、Parquet。新项目选择“范围打标签”，在标注规范中应用“订单数据质量核验”或自行配置。每行仍是一个样本，可标整行、一个单元格或同一行的多个字段。
- 需求方按文件、工作表预览前 100 行；标注员只能读取任务包中的样本，每页最多 100 行。点击“查看此行”切换当前样本，有未保存的正式标注时会先提醒。
- 半结构化输入支持 JSON、JSONL、XML、YAML/YML。树形字段和原文都能选取文本创建实体；关系端点可选字段或实体。原文内容只读，不修改上传文件。
- 路径定位使用 JSON Pointer，例如 `/order/items/0/name`；字段名中的 `/`、`~` 分别写成 `~1`、`~0`，空路径表示根节点。XML 使用解析树路径，例如 `/children/0/text`、`/attributes/id`。
- 规范预览的试标仅保存在当前界面。保存规范会创建新版本；已发布任务、历史结果继续使用冻结版本。
- 旧“结构化实体抽取”仍可读取和编辑。已有项目要使用范围标签，在规范设置中选择“范围打标签”，保存新规范，再发布后续任务；不自动转换历史结果。
- 发布页按名称或来源搜索，搜索后回到第一页，保留此前已选样本。“全选搜索结果”仅选择当前匹配的可发布样本。包分配最多显示 5 项，悬浮或聚焦可查看全部包号、样本数和标注人数。

## 共用代码

- `SpecSettingsFrame`、`BusinessPresetPicker`、`LabelDefinitionEditor` 统一图像、时序、结构化及半结构化的规范设置框架，具体业务模板只是可修改的预填配置。
- `RecordEditorRegistry` 根据冻结的 `editorKey` 选择记录编辑器，规范预览、任务、审核和重标共用它。`RecordTable` 管理表格展示；`DocumentViews` 管理文档树、原文及定位。
- `useRecordInput`、`useAnnotationDraft` 处理记录加载、草稿、只读、保存状态、错误反馈与离开提醒。`NativeAssignment` 的公共保存函数直接发送结果对象，同时使用冻结样本的输入摘要和草稿版本。
- `ParallelPublish` 是四类任务的公共发布流程；分包展示抽取为 `PackageDistribution`，名称及来源匹配抽取为 `sampleMatches`。冻结范围、幂等发布与过期检查仍由原工作流保障。

## 标注服务接口

以下均位于 `/api/labeling/v1`，沿用现有登录与项目权限：

| GET 路径 | 行为 |
|---|---|
| `/projects/{project}/record-preview` | 需求方的表格预览 |
| `/assignments/{assignment}/record-preview` | 当前任务包的表格预览 |
| `/projects/{project}/samples/{sample}/source-view` | 需求方的当前文档原文及映射 |
| `/assignments/{assignment}/samples/{sample}/source-view` | 标注员已分配文档的原文及映射 |

表格查询必须传 `sourceResourceId`，可传 `sheet`、`limit`（1–100）和 `cursor`（起始偏移，默认 0）。响应包含有序 `columns`、`rows`、来源格式、工作表、总行数与下一页游标。任务接口按 `package_item` 限定访问。

原文接口仅返回当前记录片段，包含 `raw`、`format`、`inputHash` 和 `fields`。映射中的原文坐标及实体坐标均采用 UTF-16。JSON 转义、XML 实体、YAML 引号及折叠文本映射为完整片段；跨节点、语法区域和不完整转义的选区不允许提交。旧输入从保留的原始资源生成展示信息，不重写已有输入摘要。

新插件是 `structured-range-annotation@1.0.0`，输入契约沿用 `structured-record-input-v1`，结果格式为 `structured-range-result-v1`：

```json
{
  "schemaVersion": "structured-range-result@1.0.0",
  "marks": [
    {"id": "row-1", "scope": "row", "paths": [], "labelId": "valid"},
    {"id": "cells-1", "scope": "cells", "paths": ["/amount", "/note"], "labelId": "business-error"}
  ],
  "notes": "核对依据"
}
```

同一范围保留一个可修改标签，整行和不同单元格范围分别保留。字段路径必须存在且指向顶层列；数字、空值、嵌套 Parquet 单元格均可作为完整单元格标注。沿用现有 CSV/JSONL/Parquet ZIP 导出，标注和来源信息写入旁注，不覆盖原始文件。

草稿请求的 `result` 直接是上述对象或当前插件的结果对象，不能再包装一层 `result`。读取草稿、参考结果和审核结果也使用同一层级。

## 验证与本地运行

前端执行 `npm run tsc`，并执行 `node --test src/pages/labeling/*.test.mjs src/services/labelingTemplates.test.mjs`。后端执行记录工作流和插件注册测试，并为 `record.test.python` 指定已安装适配器依赖的 Python。适配器目录执行 `python test_source_view.py -v`。

本地验收使用 `start.ps1 -Mode fullstack` 运行工作区标注服务源码。固定模式从已提交后端版本生成，提交并按既有 `refresh-backend.ps1` 流程更新后，才会包含本次新增插件和原文映射模块。本次不提交、推送或部署，也不引入训练平台服务。
