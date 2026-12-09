# TSS 数据标注平台

面向图像、时间序列、表格和文档的协作标注平台。项目负责人发布任务，标注员或 AI 按标注规范提交结果。负责人可以退回需要重标的样本，也可以把已确认的结果导出为数据集。

[![产品指南](docs/images/badges/guide.svg)](https://github.com/tssai-lab/tss-data-labeling/blob/backend/docs/labeling-v1.1/01-product.md)
[![React 前端源码](docs/images/badges/frontend.svg)](https://github.com/tssai-lab/tss-data-labeling/tree/frontend/src/pages/labeling)
[![Spring Boot 后端源码](docs/images/badges/backend.svg)](https://github.com/tssai-lab/tss-data-labeling/tree/backend/labeling-service)
[![成果导出格式](docs/images/badges/export.svg)](https://github.com/tssai-lab/tss-data-labeling/blob/backend/docs/labeling-v1.1/11-export-contract.md)

![时序窗口编辑器中，循环泵电流曲线的高负载区间已被选中并添加标签](docs/images/timeseries-window.png)

*时序标注示例。蓝框标出了模拟电流曲线中持续 25 秒的高负载区间，标注结果保留起止时间和标签。*

## 支持的标注任务

| 数据类型 | 标注任务 | 常用导出格式 |
| --- | --- | --- |
| 图像 | 为整张图片选择类别 | CSV、JSONL |
| 时间序列 | 在曲线上选取时间窗口并添加标签 | 窗口 CSV、JSONL |
| 结构化表格 | 从记录中提取实体 | CSV、Parquet、JSONL |
| 半结构化文档 | 标注实体之间的关系 | 原文记录和关系标注分别导出为 JSONL |

导出包附带版本清单，可查到本批样本使用的数据、标注规范和插件版本。使用 AI 时，还会记录对应的模型版本。[查看架构与接口文档](https://github.com/tssai-lab/tss-data-labeling/tree/backend/docs/labeling-v1.1)
