import { Alert, Button, Modal, Select, Space, Typography } from 'antd';
import { useEffect, useState } from 'react';
import ClassificationImageEditor from './ClassificationImageEditor';
import MultilabelImageEditor from './MultilabelImageEditor';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import { recordEditor } from './RecordEditorRegistry';
import { editorBinding } from '@/services/editorBinding';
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
  const resolved = editorBinding(entry);
  const editorKey = resolved.binding?.editorKey;
  const RecordEditor = recordEditor(editorKey);
  const entityMode = editorKey !== 'semi-structured-relation-annotation-editor';
  return <>
    <Button onClick={() => setOpen(true)}>查看历史标注（{entries.length}）</Button>
    <Modal title="历史标注（只读参考）" width="min(1200px, calc(100vw - 32px))" open={open} onCancel={() => setOpen(false)} footer={null} destroyOnHidden>
      <Space direction="vertical" style={{ width: '100%' }}>
        <Select style={{ width: '100%' }} value={entry.submissionId} onChange={setSelected}
          options={entries.map((item) => ({ value: item.submissionId, label: `${item.annotatorName} · ${formatDisplayDateTime(item.submittedAt)} · 规范第 ${item.versionNo} 版` }))} />
        <Typography.Text type="secondary">{entry.instructions || '未填写标注说明'}。历史结果不会填入当前标注。</Typography.Text>
        {open && (resolved.error ? <Alert type="warning" showIcon message={resolved.error} /> : entry.templateId === 'image-classification' && imageUrl ?
          <ClassificationImageEditor imageUrl={imageUrl} labels={entry.labels} value={entry.result?.labelId || ''} disabled /> :
          entry.templateId === 'image-multilabel' && imageUrl ?
          <MultilabelImageEditor imageUrl={imageUrl} labels={entry.labels} value={entry.result?.labelIds || []} disabled /> :
          entry.templateId === 'time-series-window' ?
          <TimeSeriesWindowEditor key={entry.submissionId} path={path} labels={entry.labels} result={entry.result} resultSchemaVersion={entry.templateVersion} readOnly instructions={entry.instructions} /> :
          RecordEditor ? <RecordEditor key={entry.submissionId} path={path} mode={entityMode ? 'entity' : 'relation'} result={entry.result} resultSchemaId={entry.resultSchemaId || resolved.binding?.resultSchemaId || ''} entityLabels={editorKey === 'structured-range-annotation-editor' ? entry.labels : entry.editorConfig?.entityLabels || []} relationLabels={entityMode ? [] : entry.labels} readOnly /> : <Alert type="info" message="当前历史结果没有可用的只读预览" />)}
      </Space>
    </Modal>
  </>;
}
