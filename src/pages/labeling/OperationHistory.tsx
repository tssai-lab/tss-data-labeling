import { loadedPagination } from './presentation';
import { Link } from '@umijs/max';
import { HelpHint } from './SpecSettingsUi';
import ui from './workspaceUi.less';
import { Alert, Button, Space, Table, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError } from '@/services/labeling';
import { type OperationReceipt, ownerApi } from '@/services/labelingOwner';
import { labelingDateTime as formatDisplayDateTime } from './presentation';

export default function OperationHistory({
  global = false,
}: {
  global?: boolean;
}) {
  const [rows, setRows] = useState<OperationReceipt[]>([]),
    [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const requestVersion = useRef(0);
  async function load(next?: string | null, signal?: AbortSignal) {
    const request = ++requestVersion.current;
    setLoading(true);
    setError('');
    try {
      const page = global
        ? await ownerApi.adminReceipts(next, signal)
        : await ownerApi.receipts(next, signal);
      if (!signal?.aborted && request === requestVersion.current) {
        setRows((old) => (next ? [...old, ...page.items] : page.items));
        setCursor(page.nextCursor);
        if (!next) setPageNumber(1);
      }
    } catch (e) {
      if (!signal?.aborted && request === requestVersion.current) setError(describeLabelingError(e));
    } finally {
      if (!signal?.aborted && request === requestVersion.current) setLoading(false);
    }
  }
  useEffect(() => {
    const abort = new AbortController();
    void load(null, abort.signal);
    return () => { abort.abort(); requestVersion.current += 1; };
  }, [global]);
  const label = (r: OperationReceipt) =>
    r.operation.split('/').at(-1) || r.operation;
  return (
    <>
      {error && <Alert type="error" message={error} />}
      <div className={ui.listToolbar}>
        <Space wrap><strong>操作记录</strong>
          <HelpHint text="仅显示服务器已持久保存操作回执的记录；资源编号可用于恢复查询。" label="操作记录说明" />
          {global && <Typography.Text type="secondary">仅标注管理员可查看</Typography.Text>}
        </Space>
        <Button disabled={loading} onClick={() => void load()}>刷新操作记录</Button>
      </div>
      <Table<OperationReceipt>
        rowKey={(r) => `${r.operation}:${r.idempotencyKey}`}
        loading={loading}
        dataSource={rows}
        pagination={{ ...loadedPagination(rows.length, !!cursor), current: pageNumber, onChange: setPageNumber }}
        scroll={{ x: 600 }}
        columns={[
          ...(global
            ? [
                {
                  title: '操作人',
                  render: (_: unknown, r: OperationReceipt) => (
                    <span
                      title={`账号：${r.identityUserId || '未知'}；身份编号：${r.actorId || '未知'}`}
                    >
                      {r.actorName ||
                        r.identityUserId ||
                        r.actorId ||
                        '未知用户'}
                    </span>
                  ),
                },
              ]
            : []),
          { title: '操作', render: (_, r) => label(r) },
          {
            title: '资源编号',
            render: (_, r) => (
              <Typography.Text copyable>{r.resourceId}</Typography.Text>
            ),
          },
          {
            title: '时间',
            dataIndex: 'createdAt',
            render: formatDisplayDateTime,
          },
          {
            title: '查看',
            render: (_, r) =>
              typeof r.response.submissionId === 'string' ? (
                <Link
                  to={`/labeling/submissions/${encodeURIComponent(r.response.submissionId)}`}
                >
                  提交详情
                </Link>
              ) : (
                <details>
                  <summary>操作回执</summary>
                  <pre
                    style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
                  >
                    {JSON.stringify(r.response, null, 2)}
                  </pre>
                </details>
              ),
          },
        ]}
      />
      {cursor && (
        <Button disabled={loading} onClick={() => void load(cursor)}>
          加载更多操作记录
        </Button>
      )}
    </>
  );
}
