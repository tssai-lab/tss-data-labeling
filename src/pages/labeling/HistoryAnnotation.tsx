import { specVersionName } from './presentation';
import { Button, Modal, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import ClassificationImageEditor from './ClassificationImageEditor';
import MultilabelImageEditor from './MultilabelImageEditor';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import RecordDataEditor from './RecordDataEditor';
import { nativeEditorResult } from './nativeEditorResult';
import { labelingDateTime as formatDisplayDateTime } from './presentation';

export default function HistoryAnnotation({ assignmentId, sampleId, entries, imageUrl }: {
  assignmentId: string; sampleId: string; entries?: any[]; imageUrl?: string;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState('');
  useEffect(() => { setOpen(false); setSelected(''); }, [sampleId, assignmentId]);
  if (!entries?.length) return null;
  const entry = entries.find((item) => item.submissionId === selected) || entries[0];
  const path = `/assignments/${assignmentId}/samples/${sampleId}/data`;
  const result = nativeEditorResult(entry.result);
  return <>
    <Button onClick={() => setOpen(true)}>查看历史标注（{entries.length}）</Button>
    <Modal title="历史标注（只读参考）" width="min(1200px, calc(100vw - 32px))" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnClose>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Select style={{ minWidth: 360 }} value={entry.submissionId} onChange={setSelected}
          options={entries.map((item) => ({ value: item.submissionId, label: `${item.annotatorName} · ${formatDisplayDateTime(item.submittedAt)} · ${specVersionName(item.versionNo)}` }))} />
        <Typography.Text type="secondary">{entry.instructions || '未填写标注说明'}。历史结果不会填入当前标注。</Typography.Text>
        {open && (entry.templateId === 'image-classification' && imageUrl ?
          <ClassificationImageEditor imageUrl={imageUrl} labels={entry.labels} value={entry.result?.labelId || ''} disabled /> :
          entry.templateId === 'image-multilabel' && imageUrl ?
          <MultilabelImageEditor imageUrl={imageUrl} labels={entry.labels} value={entry.result?.labelIds || []} disabled /> :
          entry.templateId === 'energy-time-series' ?
          <TimeSeriesWindowEditor key={entry.submissionId} path={path} labels={entry.labels} result={result} resultSchemaVersion={entry.templateVersion} energyRules={entry.editorConfig?.energyRules} readOnly instructions={entry.instructions} /> :
          <RecordDataEditor key={entry.submissionId} path={path} mode={entry.templateId === 'structured-entity-extraction' ? 'entity' : 'relation'} result={result} resultSchemaId={entry.resultSchemaId} entityLabels={entry.editorConfig?.entityLabels || []} relationLabels={entry.templateId === 'structured-entity-extraction' ? [] : entry.labels} readOnly />)}
      </Space>
    </Modal>
  </>;
}
