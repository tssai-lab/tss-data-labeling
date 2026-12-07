import { ArrowLeftOutlined } from '@ant-design/icons';
import { Link } from '@umijs/max';
import { Tag, Tooltip, Typography } from 'antd';
import ui from './workspaceUi.less';

const descriptions: Record<string, string> = {
  DRAFT: '项目尚未发布，可导入数据并配置标注规范。',
  OPEN: '项目进行中，可发布任务、核查结果并导出成果。',
  PAUSED: '项目已暂停，当前不能发布新任务。',
  COMPLETED: '项目已完成，可查看历史结果和导出成果。',
  ARCHIVED: '项目已归档，历史数据仅供查看。',
};

/** Common heading for image, time-series, structured and document projects. */
export default function ProjectHeader({ name, description, status, statusText }: {
  name?: string;
  description?: string | null;
  status?: string;
  statusText?: string;
}) {
  return (
    <header className={ui.projectHeading}>
      <Tooltip title="返回我的项目">
        <Link className={ui.projectBack} to="/labeling" aria-label="返回我的项目">
          <ArrowLeftOutlined />
        </Link>
      </Tooltip>
      {name && <>
        <Tooltip title={description?.trim() || name}>
          <Typography.Title className={ui.projectName} level={3}>{name}</Typography.Title>
        </Tooltip>
        {status && <Tooltip title={descriptions[status] || statusText || status}>
          <Tag tabIndex={0} className={ui.projectStatus} color={status === 'COMPLETED' ? 'success' : status === 'OPEN' ? 'processing' : undefined}>
            {statusText || status}
          </Tag>
        </Tooltip>}
      </>}
    </header>
  );
}
