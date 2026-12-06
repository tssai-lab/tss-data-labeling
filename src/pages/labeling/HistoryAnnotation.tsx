import { Alert, Button, Modal, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import FrozenResultEditor from './FrozenResultEditor';
import { formatDisplayDateTime } from '@/utils/formatDateTime';

export default function HistoryAnnotation({ assignmentId, sampleId, entries, imageUrl }: {
  assignmentId: string; sampleId: string; entries?: any[]; imageUrl?: string;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  useEffect(() => { setOpen(false); setSelected(''); }, [sampleId, assignmentId]);
  if (!entries?.length) return null;
  const entry = entries.find((item) => item.submissionId === selected) || entries[0];
  const path = `/assignments/${assignmentId}/samples/${sampleId}/data`;
  return <>
    <Button onClick={() => setOpen(true)}>查看历史标注（{entries.length}）</Button>
    <Modal title="历史标注（只读参考）" width="min(1200px, calc(100vw - 32px))" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Select style={{ width: '100%' }} value={entry.submissionId} onChange={setSelected}
          options={entries.map((item) => ({ value: item.submissionId, label: `${item.annotatorName} · ${formatDisplayDateTime(item.submittedAt)} · 规范第 ${item.versionNo} 版` }))} />
        <Typography.Text type="secondary">{entry.instructions || '未填写标注说明'}。历史结果不会填入当前标注。</Typography.Text>
        {open && <FrozenResultEditor key={entry.submissionId} spec={entry} path={path}
          imageUrl={imageUrl} result={entry.result} readOnly />}
      </Space>
    </Modal>
  </>;
}
