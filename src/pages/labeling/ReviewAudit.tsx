import { completePagination } from './presentation';
import { HelpHint } from './SpecSettingsUi';
import { Alert, Button, Table } from 'antd';
import { useEffect, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import { labelingDateTime as formatDisplayDateTime } from './presentation';
import { sampleName } from './resultDisplay';

type Label = { id: string; name: string };
const reviewNames: Record<string, string> = {
  PENDING: '待核查', ACCEPT: '已确认', MODIFY: '修订并确认',
  REJECT: '待修正', CORRECTION: '待修正',
};
function resultText(value: any, labels: Label[]): string {
  if (value == null) return '无';
  const labelName = (id: string) => labels.find((label) => label.id === id)?.name || id;
  if ('labelId' in value) return labelName(value.labelId);
  if (Array.isArray(value.labelIds)) return value.labelIds.map(labelName).join('、') || '无标注';
  const content = value.result || value;
  if (Array.isArray(content.windows)) return content.windows.map((window: any) =>
    `${window.startTime} ～ ${window.endTime}：${labelName(window.labelId)}`).join('；') || '无标注窗口';
  if (Array.isArray(content.entities) || Array.isArray(content.relations)) {
    const entities = (content.entities || []).map((entity: any) =>
      `${entity.text || entity.path || entity.id}（${labelName(entity.labelId)}，${entity.start}～${entity.end}）`);
    const relations = (content.relations || []).map((relation: any) =>
      `${relation.from} → ${relation.to}：${labelName(relation.labelId)}`);
    return [...entities, ...relations].join('；') || '无标注';
  }
  return Object.keys(content).length ? JSON.stringify(content) : '无标注';
}
function operationName(row: any): string {
  if (row.action === 'CANCEL_ACCEPT') return '取消确认';
  const verb: Record<string, string> = { ACCEPT: '确认', MODIFY: '修改并确认', REJECT: '重标', CORRECTION: '重标' };
  return `${row.action === 'REVIEW_DECIDE' ? '整包：' : ''}${verb[row.afterAction] || (row.action === 'REVIEW_DECIDE' ? '核查记录' : '历史核查记录')}`;
}

export default function ReviewAudit({
  submissionId,
  revision,
  labels = [],
}: {
  submissionId: string;
  revision: number;
  labels?: Label[];
}) {
  const [pageNumber, setPageNumber] = useState(1);
  const [open, setOpen] = useState(false),
    [rows, setRows] = useState<any[]>([]);
  const [cursor, setCursor] = useState<string | null>(null),
    [page, setPage] = useState<string>();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0);
  useEffect(() => {
    setRows([]);
    setCursor(null);
    setPageNumber(1);
    setPage(undefined);
    setError('');
  }, [submissionId, revision]);
  useEffect(() => {
    if (!open) return;
    const abort = new AbortController();
    setBusy(true);
    setError('');
    const query = new URLSearchParams({
      limit: '20',
      ...(page ? { cursor: page } : {}),
    });
    void labelingJson<any>(
      `/submissions/${submissionId}/review/audit?${query}`,
      { signal: abort.signal },
    )
      .then((value) => {
        if (!abort.signal.aborted) {
          setRows((current) =>
            page
              ? Array.from(
                  new Map(
                    [...current, ...value.items].map((row) => [
                      row.auditId,
                      row,
                    ]),
                  ).values(),
                )
              : value.items,
          );
          setCursor(value.nextCursor);
        }
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(describeLabelingError(e));
      })
      .finally(() => {
        if (!abort.signal.aborted) setBusy(false);
      });
    return () => abort.abort();
  }, [open, submissionId, revision, page, retry]);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary style={{ cursor: 'pointer' }}>核查操作记录</summary>
      {error && (
        <Alert
          type="error"
          message={error}
          action={<Button onClick={() => setRetry((v) => v + 1)}>重试</Button>}
        />
      )}
      <Table<any>
        rowKey="auditId"
        size="small"
        loading={busy}
        dataSource={[...rows].sort((a, b) =>
          (Date.parse(a.createdAt) - Date.parse(b.createdAt))
          || String(a.createdAt).localeCompare(String(b.createdAt))
          || String(a.auditId).localeCompare(String(b.auditId)))}
        pagination={{ ...completePagination(10), current: pageNumber, onChange: setPageNumber,
          showTotal: (total) => `匹配 ${total} 条，第 ${pageNumber} / ${Math.max(1, Math.ceil(total / 10))} 页` }}
        scroll={{ x: 680 }}
        columns={[
          {
            title: '样本',
            render: (_, row) => (
              <span title={row.sampleId}>{sampleName(row)}</span>
            ),
          },
          {
            title: '操作人',
            render: (_, row) => (
              <span title={row.actorId}>{row.actorName || '未知用户'}</span>
            ),
          },
          {
            title: '操作',
            render: (_, row) => operationName(row),
          },
          {
            title: '时间',
            dataIndex: 'createdAt',
            render: formatDisplayDateTime,
          },
          {
            title: '说明',
            dataIndex: 'reason',
            render: (value) => value || '—',
          },
        ]}
        expandable={{
          expandedRowRender: (row) => (
            <div style={{ overflowWrap: 'anywhere' }}>
              <Table size="small" pagination={false} rowKey="field"
                dataSource={[
                  { field: '审核状态', before: reviewNames[row.beforeAction] || '历史记录未记录', after: reviewNames[row.afterAction] || '历史记录未记录' },
                  { field: '标注结果', before: resultText(row.beforeResult, labels), after: resultText(row.afterResult, labels) },
                ]}
                columns={[{ title: '修改项', dataIndex: 'field' }, { title: '操作前', dataIndex: 'before' }, { title: '操作后', dataIndex: 'after' }]} />
              <details><summary>查看原始记录</summary>
                <pre style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify({ before: row.beforeResult, after: row.afterResult }, null, 2)}</pre>
              </details>
            </div>
          ),
        }}
      />
      {cursor && <>
        <Button disabled={busy || !!error} onClick={() => setPage(cursor)}>加载更多记录</Button>
        <HelpHint text="仍有更多记录；当前匹配数与页数仅针对已读取的记录。" label="操作记录分页说明" />
      </>}
    </details>
  );
}
