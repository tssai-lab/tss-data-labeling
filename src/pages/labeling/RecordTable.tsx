import { Alert, Button, Select, Space, Table, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import { escapePointer, fieldText, type RecordInput } from './recordEditing';
import styles from './recordWorkbench.less';

type Row = {
  sampleId: string;
  sourceRow: number;
  sheet?: string;
  record: Record<string, unknown>;
  inputHash: string;
};
type Preview = {
  columns: string[];
  sourceName: string;
  format: string;
  rows: Row[];
  sheets: string[];
  totalRows: number;
  nextCursor: number | null;
};
export default function RecordTable({
  input,
  path,
  selectedPaths = [],
  readOnly,
  onToggle,
  onSampleChange,
}: {
  input: RecordInput;
  path: string;
  selectedPaths?: string[];
  readOnly?: boolean;
  onToggle?: (path: string) => void;
  onSampleChange?: (id: string) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState(input.sheet);
  const [cursor, setCursor] = useState(0);
  const base = path.replace(/\/samples\/[^/]+\/data$/, '');
  useEffect(() => {
    setSheet(input.sheet);
    setCursor(0);
  }, [input.sampleId]);
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    setPreview(undefined);
    const query = new URLSearchParams({
      sourceResourceId: input.sourceResourceId,
      limit: '100',
      cursor: String(cursor),
      ...(sheet === undefined ? {} : { sheet }),
    });
    void labelingJson<Preview>(`${base}/record-preview?${query}`, {
      signal: abort.signal,
    })
      .then(setPreview)
      .catch((reason) => {
        if (!abort.signal.aborted) setError(describeLabelingError(reason));
      });
    return () => abort.abort();
  }, [base, input.sourceResourceId, sheet, cursor]);
  const names =
    preview?.columns || input.columns || Object.keys(input.record as object);
  const current: Row = {
    sampleId: input.sampleId,
    record: input.record as Record<string, unknown>,
    inputHash: input.inputHash,
    sourceRow: input.sourceRow,
    sheet: input.sheet,
  };
  const rows = preview?.rows || [current];
  const visible =
    rows.some((row) => row.sampleId === current.sampleId) ||
    sheet !== input.sheet
      ? rows
      : [current, ...rows.slice(0, 99)];
  return (
    <section className={styles.tableView} aria-label="表格样本预览">
      <Space wrap className={styles.metadata}>
        <Tag>
          {preview?.format || input.sourcePath.split('.').pop()?.toUpperCase()}
        </Tag>
        <Typography.Text>
          {preview?.sourceName || input.sourcePath}
        </Typography.Text>
        {!!preview?.sheets.length && (
          <Select
            aria-label="工作表"
            value={sheet}
            options={preview.sheets.map((name) => ({
              value: name,
              label: name,
            }))}
            onChange={(name) => {
              setSheet(name);
              setCursor(0);
            }}
          />
        )}
        <Typography.Text type="secondary">
          当前样本：来源第 {input.sourceRow} 行 · 最多预览 100 行
        </Typography.Text>
      </Space>
      {error && <Alert type="error" showIcon message={error} />}
      <Table<Row>
        size="small"
        rowKey="sampleId"
        dataSource={visible}
        pagination={false}
        loading={!preview && !error}
        scroll={{ x: Math.max(640, names.length * 180), y: 480 }}
        rowClassName={(row) =>
          row.sampleId === input.sampleId ? styles.activeRow : ''
        }
        columns={[
          {
            title: '来源行',
            key: 'sourceRow',
            width: 110,
            fixed: 'left',
            render: (_, row) => (
              <Space direction="vertical" size={0}>
                <span>{row.sourceRow}</span>
                {row.sampleId === input.sampleId ? (
                  <Tag>当前</Tag>
                ) : onSampleChange ? (
                  <Button
                    size="small"
                    type="link"
                    onClick={() => onSampleChange(row.sampleId)}
                  >
                    查看此行
                  </Button>
                ) : null}
              </Space>
            ),
          },
          ...names.map((name) => ({
            title: name,
            key: name,
            width: 180,
            render: (_: unknown, row: Row) => {
              const pointer = `/${escapePointer(name)}`,
                active = row.sampleId === input.sampleId;
              const text = fieldText(row.record[name]);
              return (
                <button
                  type="button"
                  className={`${styles.cell} ${active && selectedPaths.includes(pointer) ? styles.selectedCell : ''}`}
                  title={text}
                  aria-label={`第 ${row.sourceRow} 行 ${name}`}
                  aria-pressed={active && selectedPaths.includes(pointer)}
                  disabled={readOnly || !active || !onToggle}
                  onClick={() => onToggle?.(pointer)}
                >
                  <span>{text}</span>
                </button>
              );
            },
          })),
        ]}
      />
      {path.startsWith('/assignments/') && (
        <Space className={styles.metadata}>
          <Button
            disabled={!cursor}
            onClick={() => setCursor(Math.max(0, cursor - 100))}
          >
            上一页
          </Button>
          <Button
            disabled={preview?.nextCursor == null}
            onClick={() => setCursor(preview?.nextCursor || 0)}
          >
            下一页
          </Button>
          <span>包内此来源共 {preview?.totalRows || 0} 行</span>
        </Space>
      )}
    </section>
  );
}
