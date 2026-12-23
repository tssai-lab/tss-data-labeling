import { InfoCircleOutlined } from '@ant-design/icons';
import { Alert } from 'antd';
import ui from './workspaceUi.less';

export default function InstructionNote({ text, display = 'expanded' }: {
  text?: string; display?: 'expanded' | 'collapsed' | 'plain';
}) {
  if (!text?.trim()) return null;
  if (display === 'collapsed') return <details className={ui.instructionNote}>
    <summary><InfoCircleOutlined />标注说明</summary>
    <div>{text}</div>
  </details>;
  if (display === 'plain') return <section className={ui.instructionNote} aria-label="标注说明">
    <strong>标注说明</strong><div>{text}</div>
  </section>;
  return <Alert showIcon type="info" message="标注说明" description={text} />;
}
