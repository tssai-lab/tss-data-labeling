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
        <Typography.Title level={4}>普通 CSV 如何生成时序曲线</Typography.Title>
        <Typography.Paragraph>
          点击 CSV 文件旁的“配置时间与数值列”，打开独立的“整理 CSV 字段”抽屉，不需要先勾选底部核对框。
          选择时间列、一个数值列和可选分组列，再点击“预览时序样本”，成功后自动返回导入列表。
          例如按站点分组时，不同站点分别生成曲线。预览不会直接创建标注样本；
          确认曲线后再勾选并点击“生成所选时序样本”。
          已应用的配置会保存，重新打开或刷新页面可恢复；勾选已配置的 CSV 文件可选中其全部曲线，也可逐条选择。
          已整理好的时序 JSON 和可识别的站点日能耗包可以直接预览曲线。
        </Typography.Paragraph>
        <Typography.Title level={4}>模板与字段绑定</Typography.Title>
        <Typography.Paragraph>
          在项目“标注设置”选择模板，编辑标签和说明并预览。时序 CSV 的时间列、数值列和分组列
          必须从已上传文件的实际列名中选择；每次映射一个数值列。
          模板是可修改的配置起点，保存后生成项目规范版本。
        </Typography.Paragraph>
        <Typography.Title level={4}>时序时间与数值</Typography.Title>
        <Typography.Paragraph>
          横轴使用时间，纵轴使用对应数值。CSV 可以选择日期时间和所属时区，
          或使用整数毫秒时间戳；秒和小时不会自动换算成毫秒。
          每条曲线需要 2～50000 个时间点，同组时间不能重复。空数值保留为缺测，不自动补零或修改负值。
          导入页的“曲线时间点”统计所有待选曲线的时间点总数，CSV 行数在提示和文件列表中单独显示。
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
