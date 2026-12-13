import { Link } from '@umijs/max';
import { Alert, Button, Space, Table } from 'antd';
import { useEffect, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import type { NativeSpec } from '@/services/nativeLabeling';
import { completePagination, specVersionName } from './presentation';
import { HelpHint } from './SpecSettingsUi';
import { sampleName } from './resultDisplay';

export default function OutcomeDetails({ snapshotId, versions }: { snapshotId: string; versions: NativeSpec[] }) {
  const [snapshot, setSnapshot] = useState<any>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setBusy(true); setError(''); setSnapshot(undefined);
    void labelingJson<any>(`/final-snapshots/${snapshotId}`, { signal: abort.signal })
      .then((value) => { if (!abort.signal.aborted) setSnapshot(value); })
      .catch((reason) => { if (!abort.signal.aborted) setError(describeLabelingError(reason)); })
      .finally(() => { if (!abort.signal.aborted) setBusy(false); });
    return () => abort.abort();
  }, [snapshotId, retry]);
  return <>
    <Space style={{ marginBottom: 12 }}>成果明细<HelpHint text="展示保存成果时固定的结果，不随后续标注和核查变化。" label="成果明细说明" /></Space>
    {error && <Alert type="error" message={error} action={<Button disabled={busy} onClick={() => setRetry((value) => value + 1)}>重试</Button>} />}
    <Table<any> rowKey="sampleId" size="small" loading={busy} dataSource={snapshot?.items || []}
      scroll={{ x: 680 }} pagination={completePagination(10, '个样本')}
      columns={[
        { title: '样本', ellipsis: true, width: 280, render: (_, row) => <span title={row.sampleId}>{sampleName(row)}</span> },
        { title: '规范', render: (_, row) => specVersionName(versions.find((version) => version.specVersionId === row.specVersionId)?.versionNo) },
        { title: '来源', render: (_, row) => ({ HUMAN: '人工标注', AI: 'AI 标注', OWNER: '需求方修订', AGGREGATION: '集成结果' } as Record<string, string>)[row.sourceKind] || '其他来源' },
        { title: '核查版本', dataIndex: 'reviewRevision' },
        { title: '来源记录', render: (_, row) => row.submissionId ? <Link to={`/labeling/submissions/${encodeURIComponent(row.submissionId)}`}>查看提交</Link> : <span title={row.executionId}>执行记录</span> },
      ]} />
  </>;
}
