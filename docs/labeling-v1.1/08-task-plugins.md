# 可信任务插件注册机制（第一版）

更新：2026-12-05。

历史 `label-studio-v1` XML 规范已从创建、项目详情、预览和运行路径停用。新建规范、发布、读取任务及结果操作均不能再使用该格式；数据库中的旧规范和结果行暂时保留，不做硬删除。新时序任务使用平台格式 `time-series-window-input-v2`。旧 `label-studio-task-v1` 仅保留为旧通用 JSON 任务导入时识别的兼容别名，导入后写入平台格式名 `platform-task-input-v1`；它不出现在新插件目录，也不代表使用 XML、Label Studio 编辑器或 Label Studio 任务 API。历史数据库记录不被批量改写；已归档的旧时序插件项目不会被伪装成新窗口数据。

插件是随平台源码构建、随服务发布的可信代码。后端分别注册数据大类插件和标注方式插件；前端登记对应的编辑器实现，并通过目录核对版本。此版本没有用户上传 JAR、JavaScript 或 ZIP 后直接执行的能力。

## 通用类型与业务模板

创建项目先选数据大类，再选该类下的标注方式：图像 → 整图单标签分类；时序 → 时序窗口标注；结构化 → 实体抽取；半结构化 → 关系标注。四类都绑定各自版本化的大类、标注插件、编辑器、输入/结果 Schema 和校验/导出实现。标签与说明在项目规范中填写；业务模板仅预填内容，不决定编辑器。旧通用时序和站点日能耗标注方式已从插件注册表移除；其历史数据库记录保留，旧时序项目已归档且不再由当前应用读取或编辑。

整图分类是图像大类下的标注方式；标签与说明在创建项目后的“标注设置”中配置。能耗、温度、电流是时序业务内容，不再各占一个创建入口。新业务优先复用现有输入、校验和导出能力，只有通用能力无法表达的新交互或数据结构才考虑扩展插件。
图像大类作为独立的 `image@1.0.0` 数据大类插件注册，负责共用的图片归档解析和按样本授权读取。整图单标签分类与整图多标签分类是 `TaskPlugin` 标注方式插件，通过 `categoryId=image`、`categoryVersion=1.0.0` 声明归属，并分别负责结果校验和导出。整图多标签的后端实现、前端注册和编辑器保留；前端可信模板注册中的 `projectCreation` 设为 `false`，因此当前新建项目选择器不展示该选项。这只是产品界面隐藏，不是插件代码删除或安全权限边界。启动时校验大类是否安装及输入契约是否一致；创建页通过 `/task-categories` 与 `/task-templates` 同时核对前后端版本。项目和规范绑定实际标注方式插件版本，不把业务模板当作编辑器或插件。

时序大类独立注册为 `time-series@2.0.0`，使用平台输入契约 `time-series-window-input-v2`。当前唯一可新建的时序标注方式是 `time-series-window@2.0.0`，通过 `categoryId=time-series`、`categoryVersion=2.0.0` 引用大类。它使用平台自研的曲线窗口编辑器、`time-series-window-v2` 结果格式和对应的 Java 校验器。站点日能耗 ZIP 由输入适配器转换为通用时间轴样本，不再作为独立任务插件注册。

当前已注册的数据大类如下：

| 大类插件 ID@版本 | 公共输入契约 | 责任 |
|---|---|---|
| `image@1.0.0` | `image` / `image-classification-input@1.0.0` | 图片归档解析、媒体信息和按样本授权的图片读取 |
| `time-series@2.0.0` | `time-series-window-input-v2` / `time-series-window-input@2.0.0` | 平台时序输入 JSON 的解析和按样本读取 |
| `structured@1.0.0` | `structured-record-input-v1` / `structured-record-input@1.0.0` | CSV/XLSX/Parquet 记录导入、样本读取 |
| `semi-structured@1.0.0` | `semi-structured-document-input-v1` / `semi-structured-document-input@1.0.0` | JSON/JSONL/XML/YAML 文档导入、样本读取 |

大类插件处理该类数据的共用输入边界；下面的标注方式插件决定具体结果契约、编辑器和导出。站点日能耗是时序业务数据及输入适配器，不是一个插件大类或一个具体标注方式。

注意：数据大类和标注方式分别注册。当前启用的是**时序数据大类** `time-series@2.0.0`；旧版同名时序标注方式以及站点日能耗标注方式已删除。数据库中的旧项目由 V43 标记为归档并保留原始数据，但归档不代表应用仍支持读取旧结果。

数据适配不等于新的任务插件。时序窗口方式可导入带有 `series.time`（递增 Unix 毫秒）与 `series.value` 数值列的原生任务 JSON；站点日适配器另支持 ZIP 根目录下的 `manifest.json` 与 `sample/station_day_tasks_2k.csv`，按行转换成通用时间轴样本。业务模板只预填标签和说明，保存前可修改；指南中的阈值尚需业务确认。旧插件的结果契约不再提供，新建项目和任务统一使用时序窗口结果契约。

## 已安装契约

| 插件 ID | 版本 | 任务类型 | 编辑器键 | 默认结果格式 | 用途 |
|---|---|---|---|---|---|
| time-series-window | 2.0.0 | TIME_SERIES | time-series-window-editor | time-series-window-v2 | 时序窗口标注，可选站点日能耗业务模板 |
| structured-entity-extraction | 1.0.0 | STRUCTURED | structured-entity-extraction-editor | structured-entity-result-v1 | 表格记录中的人物、组织、地点、产品等实体抽取 |
| semi-structured-relation-annotation | 1.0.0 | SEMI_STRUCTURED | semi-structured-relation-annotation-editor | semi-structured-relation-result-v1 | JSON/XML/YAML 等文档中的实体或字段关系标注 |
| image-classification | 1.0.0 | IMAGE_CLASSIFICATION | image-classification-editor | image-classification-v1 | 图像标注下的整图单标签分类；兼容已有项目 |
| image-multilabel | 1.0.0 | IMAGE_MULTILABEL | image-multilabel-editor | image-multilabel-v1 | 保留整图多标签实现及结果校验/CSV 导出；当前不在前端新建项目选项中展示 |

时序窗口结果结构为 `{ schemaVersion: "1.0.0", windows: [{ id, startTime, endTime, labelId }] }`。窗口边界必须是该样本时间轴中的毫秒时间戳，标签必须属于冻结规范。此结果由时序窗口插件自行校验和导出。

标注方式注册表不再包含旧通用 `time-series@1.0.0` 和 `energy-station-day@1.0.0`，旧项目由 V43 归档并保留数据库原始记录；这些记录不会被转换成新窗口结果，当前应用不支持读取/编辑。当前启用的时序数据大类是 `time-series@2.0.0`，为 `time-series-window@2.0.0` 提供平台输入契约。旧 `TimeSeriesCategoryPlugin` 类不是 Spring 注册项，不参与当前目录。旧通用 `COMPUTER_VISION` 项目由 V42 归档并从项目列表隐藏，关联数据仍保留。站点日 ZIP 输入适配器继续供 `time-series-window` 使用。

整图单标签分类使用图片大类的导入层把每张图片作为样本。领取后由 `/assignments/{assignmentId}/samples/{sampleId}/data` 按领取人和样本范围授权读取图片 URL、媒体类型和元数据；不能依赖旧的通用 `fileUrl` 读取任务样本。结构化/半结构化使用各自的实体抽取与关系标注编辑器，通过 `RecordDataAdapter` 调用独立的 `record-data-adapter`；当前运行链路不调用 Label Studio XML、SDK 编辑器或 Task API。旧数据库行仍保留，但当前源码不提供旧 Label Studio 结果转换。

四类任务现均有平台自己的编辑器和结果契约；结构化/半结构化记录数据由独立 `record-data-adapter` 处理。活跃源码不再保留 Label Studio SDK、编辑器或转换器；旧数据库规范/结果仍留存，但当前应用不支持旧格式读取或转换。

## 使用流程

1. 需求方创建项目，选择图像、时序、结构化或半结构化类别，再选该类别下可用的标注方式；平台匹配后端已启用且前端已安装的插件。
2. 平台保存项目的插件 ID 和版本，使用通用输入适配导入未标注数据；需要时配置 CSV 字段和分组。
3. 需求方配置标签和说明，保存规范版本；规范固定插件版本、输入/结果 schema 和摘要。
4. 发布时选择人工或 AI。人工按包领取，宿主按 `editorKey` 打开编辑器；AI 按范围执行，通过已有 Worker 接口读取输入并回报结果。
5. 插件校验单样本草稿与完成条件，平台校验整包是否齐全、版本是否一致及操作者权限。
6. 需求方核查、修订或再次发布，确认后固定成果快照，再由该快照对应版本的插件导出。

插件登记不会自动接入 AI 模型。模型或规则 Agent 的部署、任务能力匹配及质量验收仍走现有 AI 执行流程。

## 标注员提供方与结果集成策略

任务类型描述数据及标注结果契约；标注员提供方描述谁以何种执行方式产出结果；集成策略描述如何读取多个结果并生成可审核的建议。这三者是独立扩展点，新增模型、人工团队或投票算法不应因此复制一份数据插件。

### 执行能力契约注册

任务插件通过 `TaskCapabilityRegistry` 声明稳定的执行能力契约：`data.import`、`data.read`、`result.validate`、`result.completion` 和 `result.export`。每项包含契约版本、是否为创建项目所必需、当前就绪状态；旧版 `capabilities` 布尔对象继续返回，供旧前端兼容。插件目录将能力清单与模板、编辑器和导出格式一起返回。必需能力未就绪时，目录将模板标为不可创建，并列出缺失能力；历史数据只有在其冻结插件版本仍安装时才可按原契约解析。

新增数据类型仍实现平台可信的 `TaskPlugin` 接口，并在前后端注册同一 `templateId@version`。接口承载实际导入、读取、校验、完成判断和导出处理；能力清单说明哪些处理可用，不会从声明自动生成执行代码。增加新的能力类别时，应先定义稳定 ID、版本和调用契约，再由插件提供实现并注册，不能只在 UI 声明为就绪。

当前内置提供方如下：

| 提供方 ID@版本 | 标注员类型 | 执行模式 | 说明 |
|---|---|---|---|
| `human-pool@1.0.0` | `HUMAN` | `HUMAN_POOL` | 人工领取任务包、保存草稿并提交 |
| `ai-agent-worker@1.0.0` | `MODEL` | `AI_AGENT` | Worker 执行；具体 Agent、模型版本和能力由 Agent 配置决定 |

后端通过 `AnnotatorProvider` Spring Bean 注册，并由 `AnnotatorProviderRegistry` 按提供方版本索引、按执行模式分派。注册表拒绝重复的提供方版本和重复执行模式。`GET /api/labeling/v1/annotator-providers` 返回已安装的提供方描述；Agent 列表还返回其 `providerId`、`providerVersion`、`annotatorType` 和能力声明。发布前可选择纯人工、纯 AI 或人工 + AI，并分别设置每样本人工人数和本轮最多 10 个 Agent。确认发布时，在同一轮创建人工席位和 AI 执行单元；共用 `round_item` 冻结范围及样本占用。只有人工席位与所有 AI 执行都结束后才释放占用。已关闭的混合轮次不能重新打开；取消混合轮次前需先结束 AI 执行。

人工提交和 AI 执行会冻结 `annotatorProviderId`、`annotatorProviderVersion`、`annotatorType`；AI 来源另带 Agent 身份与模型版本。结果候选查询、成果快照和插件导出均保留这些来源字段。V30 为历史人工和 AI 来源回填各自的内置提供方版本；历史成果快照按其原始提交或执行来源回填，不改答案内容。

结果集成策略通过 `ResultAggregationStrategy` Spring Bean 注册。策略需声明稳定且带版本的 `algorithmId`、适用任务类型、结果格式、最低独立来源数和可接受的来源类型，并返回建议结果及可追溯证据。`ResultAggregationRegistry` 校验唯一 ID；创建集成时会根据冻结规范的任务类型和结果格式精确解析策略。平台仍负责检查结果是否属于该样本和规范、来源参与者是否重复、修订/集成结果是否被误当作原始票数，并保存建议与证据。

结果集成注册框架按算法 ID、任务类型和结果格式匹配策略。算法目录 `GET /api/labeling/v1/aggregation-algorithms?taskType=...` 返回已注册策略及参数 Schema；当前没有注册可运行的内置算法，因此目录为空，提交未注册算法会返回 `UNSUPPORTED_ALGORITHM`。后续新增图像、时序或其他策略时，应按结果契约新增实现并注册，不要在 `AggregationService` 追加任务类型分支。建议仍需审核确认。

前端根据当前规范的任务类型读取策略目录，展示策略的最低独立来源数和说明；候选结果按通用 JSON 呈现。新增任务插件的集成策略注册后即可被工作台发现，不需要在工作台增加任务类型分支。

这些注册表是随服务发布的可信代码，不支持用户上传代码运行。将来配置人工团队、设置来源权重或自定义模型重试策略时，仍需继续扩展相应的轮次、答案或租约语义。

## 扩展点现状与边界

任务推荐、AI 分配、多 AI 协作和结果集成的分层职责、策略协议、来源展示及实施顺序，统一维护在[智能工作流扩展设计](13-intelligent-workflow-extension.md)。三个新增策略接口属于规划；集成复用已有 `ResultAggregationStrategy`。当前工作流快照和多个 AI 并行不代表已经实现任意算法编排。

扩展点优先解决“新增一种受支持能力时，不改平台公共生命周期”；它们不承诺业务人员无需开发即可接入任意格式、任意流程或任意模型。

| 领域 | 当前实现 | 增加能力时的做法与边界 |
|---|---|---|
| 前后端插件契约 | 后端模板目录返回模板版本、输入/结果 Schema、编辑器键、能力状态和导出格式；前端运行时只解析本地可信注册项，并在不匹配时禁用模板。 | 新增插件仍要同时登记前后端并随版本发布。当前门禁是运行时目录匹配；尚无跨两个独立仓库的 CI 构建检查。不得用远程组件地址或“找不到就回退到默认编辑器”。 |
| 导入映射 | 插件负责安全解析；记录插件支持字段映射及 Schema 校验，原生 CSV 映射支持行记录和时序分组。 | 列名别名、字段映射、分组和约束适合配置；新文件语法、不同样本切分语义或不兼容输入结构仍由可信解析器代码处理。当前没有任意可执行转换脚本，也不应把用户表达式当代码运行。 |
| 工作流阶段 | 发布计划冻结标注员清单、分配策略和 `workflowSnapshot`；当前内置 `standard-annotation@1.0.0` 固定“标注 → 需求方审核 → 成果交付”，标注阶段可并行包含人工与多个 AI。 | 新的串行阶段、专家角色和分支条件需要增加经过校验的工作流版本及状态迁移实现；不能只改 JSON 就宣称平台支持新流程。旧计划继续按已冻结快照解释。 |
| 结果集成 | `ResultAggregationStrategy` 按算法 ID、任务类型、结果格式和来源类型注册，参数经策略校验后冻结；集成只生成待审核建议。 | 为框、字段、文本或时序新增专用策略，并提供对齐/冲突证据；不能把分类多数票泛化套用到所有结果。 |
| 用量记录 | `usage_event` 记录人工提交、AI 执行和成果下载等来源事件，具有幂等来源键；当前不计算费用。 | 用量事件是未来计费的数据基础，不表示当前采用按量计费。价格、套餐、席位和结算尚未实现；本次新增按账号和四个大类累计生成样本的独立额度限制，见 [试用账号样本额度](12-trial-sample-quotas.md)，不代表已实现计费。 |
| AI Worker | Agent 声明任务能力；执行统一使用领取、租约、心跳、幂等终结和失败子集重试。租约时长通过 `labeling.ai.worker-lease-seconds` 配置，默认 120 秒，允许 10–3600 秒。 | 单 Agent 的输入/输出和错误码保持统一；模型适配器负责模型专属协议。当前未提供任意限流/自动重试策略编排；如需要，先定义重试条件、上限与计量语义，再扩展版本化策略。 |

插件契约检查是前后端配套发布的运行时门禁，不是远程插件加载：本地注册表负责确认编辑器已安装，服务端目录负责确认能力可用，模板绑定则固定精确版本和 Schema。任一项不匹配都应停止创建或编辑，并显示明确原因。由于前后端在独立 Git 仓库，跨仓库 CI 检查需要统一流水线或额外的契约制品；当前不把它描述成已经完成。

## 插件接口和平台边界

后端接口：`labeling-service/src/main/java/com/tss/labeling/plugins/TaskPlugin.java`。

插件实现以下能力：

- `descriptor()`：稳定 ID、版本、输入/结果 schema、编辑器键、能力就绪状态。
- `parseArchive()`、`validateImport()`：解析并校验自身格式；路径与压缩包边界继续受平台限制。
- `persistInputs()`：在平台保存样本之后、同一数据库事务内写入插件所需的结构化输入。
- `readInput()`：返回已授权范围内的输入；调用前平台验证 owner、assignment 或 Worker 租约。
- `validateResult()`：统一校验草稿与完成结果；`done=false` 不能被当成完成提交。
- `exportFormats()`、`export()`：编码所选冻结成果，平台负责权限、去重、ZIP、校验摘要、作业状态和下载。

项目权限、样本归属、任务领取、CAS 草稿版本、整包提交、审核、幂等和审计不属于插件可替换范围。插件必须保持校验和完成规则一致，不能自动确认 AI 或参考答案。

| 实现位置 | 作用 |
|---|---|
| 后端 `plugins/TaskPluginRegistry.java` | 版本索引、默认插件、能力目录和冻结契约检查 |
| 后端 `annotators/AnnotatorProviderRegistry.java` | 人工任务池与 AI Worker 执行提供方目录 |
| 后端 `review/ResultAggregationRegistry.java` | 按稳定算法 ID 注册结果集成策略 |
| 后端 `plugins/ImageClassificationPlugin.java` | 图片分类导入、读取、结果校验和 CSV 导出 |
| 后端 `plugins/TimeSeriesWindowPlugin.java`、`imports/TimeSeriesWindowImport.java` | 时序窗口结果校验；将站点日能耗 ZIP 输入转换为通用时序样本 |
| 后端 `plugins/BuiltInPlugins.java`、`NativeTaskPlugin.java` | 通用图像/时序的原生编辑器适配注册 |
| 前端 `src/services/labelingTemplates.mjs` | 可信插件描述、精确版本匹配及服务器能力联合检查 |
| 前端 `ServerWorkspace.tsx`、`assignment.tsx`、`TaskEditorHost.tsx` | 项目模板选择、领取工作区和编辑器装配 |

后端路径相对 `labeling-service/src/main/java/com/tss/labeling/`；前端页面路径相对 `src/pages/labeling/`。

## 注册和能力查询

后端通过 Spring 的 `TaskPlugin` Bean 集合构造 `TaskPluginRegistry`。重复 `ID@版本`、同任务类型多个默认版本、声明导出能力却未提供导出格式，会在启动阶段报错。

现有 `GET /api/labeling/v1/task-templates` 返回插件列表。每项包含：

```json
{
  "templateId": "time-series-window",
  "templateVersion": "1.0.0",
  "name": "时序窗口标注",
  "taskType": "TIME_SERIES",
  "editorKey": "time-series-window-editor",
  "inputFormat": "time-series-window-input-v2",
  "resultFormat": "time-series-window-v2",
  "inputSchemaId": "time-series-window-input@2.0.0",
  "resultSchemaId": "time-series-window-result@2.0.0",
  "enabled": true,
  "creationAvailable": true,
  "defaultVersion": true,
  "capabilities": {
    "importer": true,
    "inputReader": true,
    "resultValidator": true,
    "completion": true,
    "exporter": true
  },
  "exportFormats": ["time-series-window-jsonl-zip"]
}
```

实际响应还包含 `schemaDigest`。`enabled` 只有在插件启用且五项必要能力全部就绪时才为真。前端同时检查本地是否安装对应版本和编辑器，不认识的版本保留为不可选项，不能拿别的编辑器回退。

`creationAvailable` 表示后端当前是否允许按该插件契约创建项目。旧通用图像标注方式不在新建目录中；V42 将 `COMPUTER_VISION` 历史项目归档并从常规项目列表隐藏。时序窗口当前为 `time-series-window@2.0.0`，使用平台输入/结果契约和自研编辑器；旧时序标注方式和 `energy-station-day` 标注方式已删除。V43 将旧时序项目归档并保留数据库记录；由于旧标注插件已删除，应用不再能查看其历史结果。结构化与半结构化方式分别为实体抽取和关系标注，使用平台自有格式及独立 Python 记录适配器。站点日 ZIP 仍通过输入适配器转换为时序窗口样本。前端依据 `categoryId` 显示对应大类下可用的标注方式。

前端可信描述在 `src/services/labelingTemplates.mjs`，组件映射在 `TaskEditorHost.tsx`，领取工作区按可信 `editorKey` 选择。服务返回的键不作为远程 URL 或动态 import 表达式。

## 当前配置、核查与成果约定

标注方式决定编辑器、输入/结果 Schema、校验器和导出器；业务模板仅预填字段、标签和说明。规范保存相同内容时拒绝创建重复版本；`completion.allowEmpty` 随规范冻结，默认 false。已确认人工结果可撤销确认后改选，原始提交不改变。历史参考只读展示，不初始化当前标注。

成果默认汇总整个项目所有规范中的唯一已确认结果；跨规范快照使用各条目的冻结插件导出，并按规范分组保存，标签编号在对应规范内解释，不能跨规范仅凭同名或同编号直接合并。导出格式取快照内所有插件支持格式的交集。接口见 [接口契约第9—11节](04-api.md)。

## 项目与历史版本

- 创建项目提交明确的 `taskType`、`templateId`、`templateVersion`；省略插件字段的历史客户端沿用该任务类型的默认版本。
- V24 给 `project` 和 `import_batch` 增加插件版本绑定，并为已有四种任务回填 1.0.0。
- V24 同时将草稿表写死的三种结果格式约束改为非空、长度受限的格式标识；具体允许的格式及内容仍由冻结插件校验，不是允许任意 JSON 直接提交。
- 新规范继续冻结插件版本、输入/结果 schema ID 和契约摘要。轮次、assignment、草稿、提交和成果通过规范引用同一版本。
- 修改规范创建新版本，不覆盖旧规范。项目后续导入采用当前绑定；已经创建的导入批次始终用批次自己的版本处理。
- 已有数据项目升级到不兼容的输入 schema 时拒绝请求，返回 `PLUGIN_INPUT_MIGRATION_REQUIRED`，需要新项目或明确的数据迁移。
- 读取历史版本时只查精确 `ID@版本`。未安装版本返回 `TEMPLATE_UNAVAILABLE`；契约摘要或 schema 不一致返回 `TEMPLATE_MISMATCH`。
- 导出根据所选成果的冻结插件版本执行。多个插件版本的成果需要分别导出，不隐式使用最新编码器。

## 成果导出接口

以下路径均以 `/api/labeling/v1` 为前缀，权限仍由平台验证：

- `GET /final-snapshots/{snapshotId}/plugin-export-formats`：查询该冻结成果版本支持的插件导出格式。
- `GET /projects/{projectId}/exports?snapshotId=...&limit=20&cursor=...`：分页读取本项目导出作业，可按成果快照筛选。
- `POST /projects/{projectId}/exports`：提交 `finalSnapshotIds`、插件提供的 `format`、`includeOriginals: false`，并携带 `Idempotency-Key`。
- `GET /exports/{exportId}`、`GET /exports/{exportId}/download`：查询作业与下载成功生成的 ZIP。

图片分类使用 `classification-csv-zip`，时序窗口使用 `time-series-window-jsonl-zip`；结构化与半结构化分别使用本插件注册的 CSV/JSONL/Parquet 或 JSONL+侧车 ZIP 导出器。冻结于旧 Label Studio 结果格式的历史成果没有当前转换器支持；需要查看或导出时必须使用旧版本应用或另行实施一次性数据迁移。

## 接入一个新插件

先检查是否能用现有图像/时序模板和输入映射完成；新增行业、标签集或阈值规则不直接等于新增插件。以下步骤仅用于确实需要扩展通用能力的情况。

1. 在后端增加一个 `TaskPlugin` 实现，声明完整描述与能力状态；以 `@Component` 或 `@Bean` 注册。尚未具备的能力应明确为 false。
2. 实现自己的解析、输入、结果/完成校验和导出；不要增加到平台服务里的任务类型 `if/switch`。
3. 在前端可信描述表登记相同版本，登记组件与工作区；组件只通过平台接口读写草稿，不自行保存身份或提交整包。
4. 增加格式转换、越权、版本不匹配、未就绪、重复注册及完整流程测试，再一同发布前后端。
5. 升级插件新增版本描述。通常应保留仍被历史规范引用的旧实现；本项目已明确选择删除旧时序标注插件，因此绑定旧插件的项目数据虽然保留在数据库中，但当前应用无法读取或编辑。不要直接修改旧版本的 schema 含义。

新插件最少交付：插件 ID/版本、输入和结果 schema、导入正反例、可信编辑器组件、服务端结果及完成规则、导出格式和完整流程测试。第一版的接口是 `TaskPlugin`，不需要另行实现一套尚不存在的 `ImportAdapter` 或 `TaskValidator` 注册系统。

## 部署和升级

前后端需要配套发布：只有后端目录存在而前端未安装对应编辑器时，该模板不可选择；只有前端描述而后端未登记时，也不能创建项目。

后端迁移当前包含 V1—V38、V40—V44（没有 V39）。V24 绑定项目和导入批次插件版本；V28—V35 固化成果来源、并行/混合发布、用量事实与执行计划快照；V36 扩展 TIFF/WebP/BMP MIME 约束；V37 增加在线模型连接；V38 支持输入资源删除；V40 保证每个样本最多一个已确认结果；V41 增加轮次引用结果索引；V42 归档旧通用图像项目；V43 归档旧时序项目并保留数据库记录，当前应用不读取旧插件结果；V44 支持取消确认、核查记录增强及图片导入预览标记。用量事件不计算费用，也不预设按量、订阅、套餐、席位或组合计费。价格与合同权益应作为独立能力设计。部署前按发布流程备份并由 Flyway 升级，保留既有迁移脚本及校验和；迁移测试覆盖 V14 历史数据升级到当前版本并断言旧结果保留。源码迁移存在不表示目标服务器已经升级或完成恢复演练。

部署后检查模板接口、创建项目返回的版本，以及当前图片和时序窗口插件各一条导入、保存、提交、审核和导出流程。旧时序标注插件已删除；绑定其版本的归档项目仍保存在数据库中，但应用不再提供历史读取或转换能力。详细发布步骤见 [RELEASE.md](../../labeling-service/RELEASE.md)。

## 验证

`TaskPluginRegistryTest` 验证重复注册、能力就绪、冻结版本及旧摘要兼容；`MigrationUpgradeTest` 验证 V14 到当前迁移的升级，并断言旧图像/时序项目被正确隐藏或归档、旧结果与成果仍保留；`ImportIntegrationTest` 包含图片与能耗的导入、授权、保存、提交、核查、导出以及在途批次版本固定。文档本次修改未重跑测试。

前端包含注册表、服务器能力与本地版本联合判断、创建项目发送精确版本、历史项目流程和插件成果导出测试。

真实数据测试通过 `-Dlabeling.energy.dataset=目录` 启用，读取目录中的 `manifest.json` 和 `sample/station_day_tasks_2k.csv`：全量验证 2,000 条样本导入及按每包 10 条发布 200 个任务包；首包验证保存、提交、核查及 JSONL 导出。测试使用临时本地数据库，不写入部署环境。它不替代浏览器操作、专家标签语义或真实 AI 模型质量验收。

最新测试数量、真实样例结果、迁移验证和跳过/阻塞项统一维护在 [STATUS.md](09-status.md)，不在本指南重复维护。对应历史阶段记录见 [归档索引](archive/README.md)；不能把原生编辑器可选测试跳过或历史版本通过记作当前全套通过。

从后端仓库根目录执行能耗数据测试，目录参数指向包含 `manifest.json` 的数据集目录：

```bash
mvn -o -f labeling-service/pom.xml \
  -Dlabeling.energy.dataset='/绝对路径/energy_kwh_anonymized_20260901-20261013_v1.0.0' test
```

`-o` 使用本机 Maven 缓存，依赖未缓存时会失败。原生编辑器测试还需完整的 Python 依赖环境，并通过 `-Dls.test.python=/绝对路径/python` 显式启用；不应把跳过记录算成通过。测试记录是上述工作区的本次结果，后续代码变更后应重新验证。

## 2026-11-25 记录插件扩展

结构化、半结构化的格式、校验、结果契约、样例及配套发布步骤详见 [10-record-data-plugins.md](10-record-data-plugins.md)。


## 图片格式扩展

图片分类使用 `ImageFormats` 与导入层，支持 JPG/JPEG、PNG、TIFF/TIF、静态 WebP、BMP，不按扩展名单独注册任务插件。新格式使用原文件摘要和原始 MIME 类型保存输入，通过授权文件接口提供同尺寸 PNG。TIFF 多页标识、预览元数据、导出关联及限制统一见 [接口契约](04-api.md) 第 3 节。

解码依赖 `com.twelvemonkeys.imageio:imageio-webp` 和 `imageio-tiff` 3.15.0，通过 Maven 打入 Spring Boot 可执行 JAR，不需要服务器额外安装本地解码器。V36 扩展图片 MIME 约束；V42 归档旧通用图像项目，不删除关联数据库记录。
