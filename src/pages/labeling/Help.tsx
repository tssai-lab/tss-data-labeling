import { Link } from '@umijs/max';
import { Card, Typography } from 'antd';
import WorkspaceLayout from './WorkspaceLayout';
import ui from './workspaceUi.less';

export default function Help() {
  return (
    <WorkspaceLayout>
      <header className={ui.pageHeader}>
        <div>
          <h1>标注使用说明</h1>
          <p>了解数据导入、标注配置、审核和成果导出的基本流程。</p>
        </div>
      </header>
      <Card title="使用指南" style={{ maxWidth: 1000 }}>
        <Typography.Paragraph>
          <Link to="/labeling">返回项目列表</Link>
        </Typography.Paragraph>
        <Typography.Title level={4}>导入数据</Typography.Title>
        <Typography.Paragraph>
          上传 ZIP 数据包，先展开预览并勾选需要的数据，再生成标注样本。
          图像选择图片，结构化和半结构化选择解析出的记录，时序选择曲线。
          底部“我已核对文件、字段和样例”用于全选或取消全选，也可以只勾选部分数据。
        </Typography.Paragraph>
        <Typography.Title level={4}>站点日能耗数据导入</Typography.Title>
        <Typography.Paragraph>
          当前时序支持未标注的站点日能耗数据包。ZIP 中的数据集目录包含 manifest.json、
          data/hourly.csv 和 data/daily.csv，支持外层数据集目录。平台按站点和日期读取完整小时表、日表，
          计算历史参考值；全量导入不要求提供 2,000 条样例表。
          也可单独导入 manifest.json 与 sample/station_day_tasks_2k.csv，样例表的标注列须为空。
          一个站点一天对应一条 24 小时曲线，无需配置 CSV 字段。预览并勾选曲线后，再生成标注样本。
          已填写标签、标注人、置信度或标注说明的数据会被拒绝；标注操作在任务发布后进行。
          普通 CSV 字段整理和通用时序 JSON 导入暂不开放。
        </Typography.Paragraph>
        <Typography.Paragraph>
          导入失败时，按提示检查缺少的清单或数据表、目录位置和文件格式。
          CSV 内容有问题时，错误明细会列出文件、所在行、字段和原因，可据此修正后重新上传。
        </Typography.Paragraph>
        <Typography.Title level={4}>模板与字段绑定</Typography.Title>
        <Typography.Paragraph>
          在项目“标注设置”选择模板，编辑标签和说明并预览。能耗时序的时间和值由数据包自动转换，
          用户只需配置时间段标注所用的标签和说明。
          模板是可修改的配置起点，保存后生成项目规范版本。
        </Typography.Paragraph>
        <Typography.Title level={4}>时序时间与数值</Typography.Title>
        <Typography.Paragraph>
          每条样本包含 00:00～23:00 的 24 个小时读数，整日主标签覆盖当日 00:00 至次日 00:00。
          时间按北京时间显示，纵轴使用对应小时能耗。
          每条曲线有 24 个时间点。空数值保留为缺测，不自动补零或修改负值。
          导入页的“曲线时间点”统计所有待选曲线的时间点总数。
        </Typography.Paragraph>
        <Typography.Title level={4}>人工标注</Typography.Title>
        <Typography.Paragraph>
          图像分类选择整图标签；时序在曲线上拖动选择时间范围，再选择标签并添加窗口。
          结构化实体抽取选择记录字段中的文本并标注实体；半结构化关系标注连接字段或已标注的实体。
          具体可用操作由项目所用插件和标注规范决定。
        </Typography.Paragraph>
        <Typography.Title level={4}>保存与提交</Typography.Title>
        <Typography.Paragraph>
          “保存草稿”保留未完成内容；“标记完成并保存”检查当前样本；任务包内样本全部完成后可提交任务包。
          需求方核查后可确认、修订或再次发布。导出读取已确认并固定的成果。
        </Typography.Paragraph>
        <Typography.Title level={4}>资源读取与权限</Typography.Title>
        <Typography.Paragraph>
          资源读取依赖登录状态、项目权限和任务领取关系。读取失败时先检查是否登录、任务是否仍由自己领取，
          以及输入文件是否仍然可用。平台为图像、时序、结构化和半结构化提供自己的编辑器，
          标注配置不执行用户上传的 React 或 JavaScript 代码。
        </Typography.Paragraph>
      </Card>
    </WorkspaceLayout>
  );
}
