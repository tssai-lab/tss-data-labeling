import { loadedPagination } from './presentation';
import { Link } from '@umijs/max';
import { Alert, Button, Table } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { labelingDateTime as formatDisplayDateTime } from './presentation';
import { describeLabelingError } from '@/services/labeling';
import { type SubmissionSummary, tasks } from '@/services/labelingTasks';

export default function MySubmissions() {
  const [rows, setRows] = useState<SubmissionSummary[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [error, setError] = useState(''),
    [loading, setLoading] = useState(false);
  const [pageNumber, setPageNumber] = useState(1);
  const requestVersion = useRef(0);
  async function load(next?: string | null, signal?: AbortSignal) {
    const request = ++requestVersion.current;
    setLoading(true);
    try {
      const page = await tasks.mySubmissions(next, signal);
      if (!signal?.aborted && request === requestVersion.current) {
        setRows((old) => (next ? [...old, ...page.items] : page.items));
        setCursor(page.nextCursor);
        if (!next) setPageNumber(1);
        setError('');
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
  }, []);
  return (
    <>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: 16,
        }}
      >
        <h3 style={{ margin: 0 }}>本人已提交结果</h3>
        <Button disabled={loading} onClick={() => void load()}>
          刷新
        </Button>
      </div>
      {error && <Alert type="error" message={error} />}
      <Table<SubmissionSummary>
        rowKey="submissionId"
        loading={loading}
        scroll={{ x: 560 }}
        dataSource={rows}
        pagination={{ ...loadedPagination(rows.length, !!cursor), current: pageNumber, onChange: setPageNumber }}
        columns={[
          { title: '提交时间', dataIndex: 'submittedAt', render: formatDisplayDateTime },
          { title: '提交编号', dataIndex: 'submissionId', ellipsis: true },
          {
            title: '操作',
            render: (_, r) => (
              <Link
                to={`/labeling/submissions/${encodeURIComponent(r.submissionId)}`}
              >
                查看结果与审核结论
              </Link>
            ),
          },
        ]}
      />
      {cursor && (
        <Button disabled={loading} onClick={() => void load(cursor)}>
          加载更多提交
        </Button>
      )}
    </>
  );
}
