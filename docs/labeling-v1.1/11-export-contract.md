# 成果导出契约

更新：2026-12-13。本文规定当前原生插件的交付格式；甲方格式表作为业务参考，内部数据模型和插件结果不因导出字段改名。源码、测试通过与服务器部署分别判断，验证记录见 [当前状态](09-status.md)。

## 1. 原生结果与业务文件

平台保留每个插件完整的原生结果。导出时转换为业务文件，不要求分类、实体、关系和时间窗口使用同一种简单标签结构。

| 大类 / 标注方式 | 可用格式 | 结果文件 |
|---|---|---|
| 图像 / 整图单标签分类 | 分类 CSV、通用 CSV、完整 JSON、精简 JSON、JSONL | `results.csv` / `tasks.csv` / `tasks.json` / `tasks.min.json` / `results.jsonl` |
| 图像 / 整图多标签分类（前端隐藏） | 多标签 CSV、通用 CSV、完整 JSON、精简 JSON、JSONL | 与单标签格式相同，结果保留 `labelIds` |
| 时序 / 时序窗口标注 | 原生 JSONL、窗口 CSV | `results.jsonl` / `windows.csv` |
| 结构化 / 实体抽取 | CSV、Parquet、JSONL | `records.csv` / `records.parquet` / `records.jsonl`；另有 `annotations.jsonl` 与 `annotation-columns.json` |
| 半结构化 / 关系标注 | 原文记录 JSONL + 标注侧车 | `documents.jsonl`、`annotations.jsonl` 及原始文档资源 |

JSONL 为 UTF-8，每个非空行是一个独立 JSON 对象。完整 JSON/JSONL 保留原生结果和来源信息；精简 JSON 有意只保留部分字段，不代替完整备份。CSV 单元格转义引号、逗号、换行，并防止表格公式注入。

CSV 对完整的十进制数（含正负号、小数和科学计数法）保留原始文本，例如 `-12.5`、`-1e-3` 不添加单引号，也不转换精度或去掉前导零。对于以 `=`、`+`、`-`、`@` 开头且不属于上述纯数字的内容，仍添加单引号防止被当作公式执行；判断时忽略首尾空白，输出保留原有空白。该修复在部署后作用于新建的导出任务，已下载的旧包保持不变。

## 2. 公共字段与插件结果

交付契约为 `tss-labeling-export@1.0.0`。完整记录与标注侧车带 `exportContractVersion`，结果自己的 `schemaVersion` / `resultSchemaId` 独立维护。

| 字段 | 含义 |
|---|---|
| `sampleId` / `sourcePath` | 平台样本 ID / 原始逻辑路径，不强制改名为 itemId 或 uri |
| `batchId` / `inputHash` | 导入批次 / 冻结成果关联的样本输入 SHA-256 |
| `specVersionId` / `resultId` | 冻结标注规范 / 采用的结果版本 |
| `pluginId` / `pluginVersion` | 标注方式插件及其版本 |
| `inputSchemaId` / `resultSchemaId` | 输入和结果契约 |
| `result` / `annotations` | 完整记录中的原生结果及其标注别名；侧车使用 annotations。具体结构由插件定义 |
| `labelDefinitions` | 完整记录中的标签 ID 与名称映射；manifest 也保留冻结标签定义 |
| `annotator` / `reviewer` | 已记录的标注人与审核人身份标识，不保证是当前显示名称 |
| `submittedAt` | 人工提交的时间；AI 或缺少对应记录时为空，不当作实际绘制/编辑时间 |
| `reviewedAt` | 冻结采用结果的审核时间；旧记录无法可靠确定时区时为空 |
| `exportedAt` | 本次导出任务创建时间，不是后台压缩完成时间 |
| `updated_at` | 原有审核更新时间兼容字段；不再把它泛称为所有操作的 time |
| `modelVersion` | 已记录的模型版本；人工结果或未知版本不生成虚构值 |

新增明确时间字段使用带时区的 ISO 8601 UTC 时间。旧成果内容不回写；旧的无时区字符串保留在兼容字段，不根据服务器当前时区猜测历史时间。

图像分类 JSONL 在 `result.labelId` 之外提供 `labelId` 与可读的 `label`；多标签保留数组及可读的 `labels`。实体与关系仍使用插件定义的实体位置、字段路径和端点结构，不压缩为单个 label。结构化主文件保留原列并增加标注与追溯列；有同名原列时通过前缀避让，实际列名映射写入 `annotation-columns.json`。

## 3. 时序窗口 CSV

格式标识 `time-series-window-csv-zip`。一个窗口输出一行，同一样本存在多个窗口时重复公共样本字段。

关键列：`sampleId,sourcePath,batchId,inputHash,specVersionId,resultId,windowId,startTime,endTime,timeUnit,labelId,label,annotator,reviewer,submittedAt,reviewedAt,exportedAt,modelVersion`。

- `startTime` 与 `endTime` 原样保留 Unix 毫秒时间戳；`timeUnit` 固定为 `unix-milliseconds`，不转换为服务器本地时间。
- 窗口边界沿用插件定义，导出不增减端点，也不擅自把区间改成闭区间或开区间。
- 允许且已确认的空结果也保留一行，窗口 ID、边界和标签为空，不伪造“正常”标签。
- 完整时间轴和采样值通过原生输入文件保留；CSV 是窗口结果表，不是完整时序输入备份。

## 4. ZIP 与版本清单

所有格式由平台打成 ZIP，含 `manifest.json`。跨规范使用 `specifications/{specVersionId}/` 分组，格式必须得到所有涉及插件的支持。

manifest 的 `schemaVersion` 为 `1.1.0`，沿用既有字段并增加以下版本信息：

| 字段 | 内容与边界 |
|---|---|
| `exportContract` | `{id: "tss-labeling-export", version: "1.0.0"}` |
| `dataVersions` | 每个导入批次的批次 ID、原始上传 ZIP SHA-256、导入时间、实际声明的数据集版本，以及本次导出样本的 ID 和冻结输入摘要 |
| `dataVersions[].scope` | 固定为 `exported-samples`；只描述本次成果选中的输入，不冒充整个动态数据集的统一版本 |
| `dataVersions[].selectedInputHash` | 按 sampleId 排序，用 `sampleId=inputHash` 行以 LF 连接后计算 SHA-256，无末尾换行；跨进程可复算 |
| `dataVersions[].declaredVersions` | 从已有样本元数据提取的真实数据集版本；未声明则为空数组 |
| `labelVersions` | 规范 ID、规范序号、标签集合摘要；标签定义保留在 specifications，不跨规范合并同名 ID |
| `pluginVersions` | 标注插件 ID/版本、数据大类插件 ID/版本、输入和结果 Schema ID |
| `modelVersions` | 成果条目中实际冻结的模型版本及来源；纯人工成果为空数组，不表示使用了模型 |
| `files` | ZIP 中结果文件与附带原文件的路径、大小和 SHA-256；manifest 不包含自身摘要 |

清单同时保留 `finalSnapshots`、`finalSnapshotIds`、`sampleCount`、`exportedBy` 和 `createdAt`。整个 ZIP 的 SHA-256 由导出任务元数据接口返回，不能把 ZIP 自身摘要写进 ZIP 而形成循环依赖。

## 5. 原始文件与审核范围

只有已确认结果进入新的当前成果；历史成果重新导出仍使用该成果冻结时的内容，不受之后取消确认影响。

- 图像有原文件时直接复制其字节；TIFF/WebP 等不以预览 PNG 替代原文件。
- 记录任务有 `sourceResourceId` 时读取其原始文件字节。JSON/XML/YAML 等原文档不通过重新序列化来冒充原文件；`documents.jsonl` 只是解析后的记录视图。
- 勾选原始数据时，同一个源资源只打包一次，每个样本在 `originalFiles` 中关联相应文件。CSV/XLSX 等源文件可能包含该样本之外的其他数据行；“只导出已确认”限定标注结果，不承诺裁剪原文件内容。
- 经适配器转换、只有平台原生 JSON 输入的时序样本按 `.json` 打包，不命名成上传 CSV，也不声称它是上传归档的逐字节副本。
- 半结构化的原文档和侧车属于该插件基本格式；关闭通用原始数据附带选项不删除该格式必需的原文档资源。

不恢复已移除的检测、分割或 Label Studio 导出路径。旧导出包不重新生成或改写；新增能力作用于之后创建的导出任务。
