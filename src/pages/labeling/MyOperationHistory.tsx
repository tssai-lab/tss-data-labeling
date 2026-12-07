import { Card } from 'antd';
import OperationHistory from './OperationHistory';
import WorkspaceLayout from './WorkspaceLayout';
import SectionPageHeader from './SectionPageHeader';

export default function MyOperationHistory() {
  return (
    <WorkspaceLayout>
      <SectionPageHeader section="我的操作记录" title="我的操作记录" description="仅显示本人在标注平台中已保存操作回执的操作。" />
      <Card>
        <OperationHistory />
      </Card>
    </WorkspaceLayout>
  );
}
