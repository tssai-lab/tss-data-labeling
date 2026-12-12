import { annotationId } from '@/services/annotationId.mjs';
import { useSaveNotification } from './useSaveNotification';
import {
  Alert,
  Button,
  Card,
  Empty,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';

type SeriesTask = {
  id?: string;
  data?: {
    series?: { time?: number[]; value?: (number | null)[] };
    [key: string]: unknown;
  };
  meta?: { displayName?: string };
};
type TimeWindow = {
  id: string;
  startTime: number;
  endTime: number;
  labelId: string;
};
export type WindowResult = { schemaVersion: string; windows: TimeWindow[] };

export default function TimeSeriesWindowEditor({
  path,
  result,
  resultSchemaVersion,
  labels = [],
  readOnly = false,
  previewOnly = false,
  allowEmpty = false,
  instructions,
  navigation,
  footerActions,
  onSave,
  onGuard,
}: {
  path: string;
  result?: Partial<WindowResult>;
  resultSchemaVersion?: string;
  labels?: readonly { id: string; name: string }[];
  readOnly?: boolean;
  previewOnly?: boolean;
  allowEmpty?: boolean;
  instructions?: string;
  navigation?: ReactNode;
  footerActions?: ReactNode;
  onSave?: (value: WindowResult, done: boolean) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
}) {
  const editable = !readOnly && !previewOnly;
  const [task, setTask] = useState<SeriesTask>();
  const [error, setError] = useState('');
  const [windows, setWindows] = useState<TimeWindow[]>(result?.windows || []);
  const schemaVersion = resultSchemaVersion || result?.schemaVersion || '2.0.0';
  const [selectedLabel, setSelectedLabel] = useState(labels[0]?.id || '');
  const [selection, setSelection] = useState<[number, number]>();
  const [saving, setSaving] = useState(false);
  const saveNotification = useSaveNotification();
  const [dirty, setDirty] = useState(false);
  const dragStart = useRef<number | undefined>(undefined);
  const times = task?.data?.series?.time || [];
  const values = task?.data?.series?.value || [];
  const minTime = times[0] || 0;
  const maxTime = times[times.length - 1] || 1;
  const range = Math.max(1, maxTime - minTime);
  const points = useMemo(
    () => values.map((value, index) => ({ time: times[index], value })),
    [times, values],
  );

  useEffect(() => {
    const abort = new AbortController();
    setTask(undefined);
    setError('');
    void labelingJson<any>(path, { signal: abort.signal })
      .then((context) => {
        const next = (context.task || {
          id: context.id,
          meta: context.meta,
          data:
            context.data ||
            (context.series ? { series: context.series } : undefined),
        }) as SeriesTask;
        const time = next?.data?.series?.time;
        const value = next?.data?.series?.value;
        if (
          !Array.isArray(time) ||
          !Array.isArray(value) ||
          time.length !== value.length ||
          time.length < 2
        )
          throw new Error('样本不符合时序窗口输入格式');
        setTask(next);
      })
      .catch((reason) => {
        if (!abort.signal.aborted) setError(describeLabelingError(reason));
      });
    return () => abort.abort();
  }, [path]);

  useEffect(() => {
    setWindows(result?.windows || []);
    setDirty(false);
  }, [path, result]);

  useEffect(() => {
    onGuard?.(
      () => !saving && (!dirty || window.confirm('当前窗口修改尚未保存，确认离开？')),
    );
    return () => onGuard?.(() => true);
  }, [dirty, saving, onGuard]);

  const x = (time: number) => 36 + ((time - minTime) / range) * 728;
  const known = values.filter(
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value),
  );
  const low = Math.min(0, ...known);
  const high = Math.max(1, ...known);
  const y = (value: number) =>
    250 - ((value - low) / Math.max(1, high - low)) * 210;
  const pathData = points
    .map(({ time, value }) =>
      typeof value === 'number' ? `${x(time)},${y(value)}` : '',
    )
    .join(' ');
  const timeAt = (event: React.PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const ratio = Math.max(
      0,
      Math.min(
        1,
        (((event.clientX - rect.left) / rect.width) * 800 - 36) / 728,
      ),
    );
    const index = Math.round(ratio * (times.length - 1));
    return times[index];
  };
  const addWindow = () => {
    if (!editable || saving || !selection) return;
    // Capture the selection before clearing it. Keep ID generation out of the
    // React state updater: updater exceptions otherwise escape into rendering.
    const [startTime, endTime] = selection;
    if (!Number.isFinite(startTime) || !Number.isFinite(endTime) || startTime >= endTime) {
      setError('请在曲线上选择有效的时间范围后再添加窗口');
      return;
    }
    if (!labels.some((label) => label.id === selectedLabel)) {
      setError('请先选择当前标注规范中的窗口标签');
      return;
    }
    try {
      const nextWindow: TimeWindow = {
        id: annotationId(),
        startTime,
        endTime,
        labelId: selectedLabel,
      };
      setWindows((current) => [...current, nextWindow]);
      setSelection(undefined);
      setDirty(true);
      setError('');
    } catch (reason) {
      setError(`添加窗口失败：${describeLabelingError(reason)}`);
    }
  };

  const save = async (done: boolean) => {
    if (!onSave || !editable || saving) return;
    if (done && !windows.length && !allowEmpty) {
      setError('至少添加一个时间窗口后才能完成标注');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave({ schemaVersion, windows }, done);
      setDirty(false);
      saveNotification.saved(done);
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {navigation}
      <Card title={task?.meta?.displayName || (previewOnly ? '时序曲线预览' : '时序窗口标注')}>
        {instructions && (
          <Typography.Paragraph>{instructions}</Typography.Paragraph>
        )}
        {error && (
          <Alert
            type="error"
            showIcon
            message={error}
            style={{ marginBottom: 12 }}
          />
        )}
        {!task ? (
          !error && <Spin />
        ) : (
          <>
            <Space wrap style={{ marginBottom: 12 }}>
              <Tag>{times.length} 个时间点</Tag>
              <Tag>{new Date(minTime).toLocaleString()}</Tag>
              <Tag>{new Date(maxTime).toLocaleString()}</Tag>
              {!previewOnly && <Typography.Text type="secondary">
                {readOnly
                  ? '只读查看曲线及已有标注区间。'
                  : '在曲线上拖动选择窗口，再选择标签并添加。'}
              </Typography.Text>}
            </Space>
            <svg
              viewBox="0 0 800 280"
              role="img"
              aria-label={previewOnly ? '时序曲线预览' : editable ? '时序曲线，拖动选择时间窗口' : '时序曲线及标注区间'}
              style={{
                width: '100%',
                background: '#f6f8fc',
                borderRadius: 8,
                touchAction: editable ? 'none' : 'auto',
              }}
              onPointerDown={editable ? (event) => {
                dragStart.current = timeAt(event);
                event.currentTarget.setPointerCapture(event.pointerId);
              } : undefined}
              onPointerUp={editable ? (event) => {
                if (dragStart.current === undefined) return;
                const start = dragStart.current;
                const end = timeAt(event);
                dragStart.current = undefined;
                setSelection(start <= end ? [start, end] : [end, start]);
              } : undefined}
            >
              <path d="M36 20 V250 H764" fill="none" stroke="#98a2b3" />
              <polyline
                points={pathData}
                fill="none"
                stroke="#2447b8"
                strokeWidth="2"
              />
              {!previewOnly && windows.map((window) => (
                <rect
                  key={window.id}
                  x={x(window.startTime)}
                  y="20"
                  width={Math.max(2, x(window.endTime) - x(window.startTime))}
                  height="230"
                  fill="#526fe522"
                  stroke="#526fe5"
                />
              ))}
              {!previewOnly && selection && (
                <rect
                  x={x(selection[0])}
                  y="20"
                  width={Math.max(2, x(selection[1]) - x(selection[0]))}
                  height="230"
                  fill="#16a08533"
                  stroke="#16a085"
                  strokeDasharray="5 3"
                />
              )}
            </svg>
            {!previewOnly && <Space wrap style={{ marginTop: 12 }}>
              <Select
                aria-label="窗口标签"
                disabled={!editable || saving}
                style={{ minWidth: 220 }}
                value={selectedLabel || undefined}
                placeholder="选择窗口标签"
                onChange={setSelectedLabel}
                options={labels.map((label) => ({
                  value: label.id,
                  label: label.name,
                }))}
              />
              <Button
                disabled={
                  !editable ||
                  saving ||
                  !selection ||
                  selection[0] === selection[1] ||
                  !selectedLabel
                }
                onClick={addWindow}
              >
                添加窗口
              </Button>
            </Space>}
            {!previewOnly && (windows.length ? (
              <div style={{ marginTop: 12 }}>
                {windows.map((window) => (
                  <Space
                    key={window.id}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      padding: '8px 0',
                      borderBottom: '1px solid #e5eaf2',
                    }}
                  >
                    <span>
                      {new Date(window.startTime).toLocaleString()} —{' '}
                      {new Date(window.endTime).toLocaleString()}
                    </span>
                    <Tag>
                      {labels.find((label) => label.id === window.labelId)
                        ?.name || window.labelId}
                    </Tag>
                    {editable && (
                      <Button
                        danger
                        size="small"
                        onClick={() => {
                          setWindows((current) =>
                            current.filter((item) => item.id !== window.id),
                          );
                          setDirty(true);
                        }}
                      >
                        删除
                      </Button>
                    )}
                  </Space>
                ))}
              </div>
            ) : (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="还没有添加窗口"
              />
            ))}
            {editable && (
              <Space style={{ marginTop: 16 }}>
                <Button
                  disabled={saving}
                  loading={saving}
                  onClick={() => void save(false)}
                >
                  保存草稿
                </Button>
                <Button
                  type="primary"
                  disabled={saving || (!allowEmpty && windows.length === 0)}
                  loading={saving}
                  onClick={() => void save(true)}
                >
                  标注完成并保存
                </Button>
                {footerActions}
              </Space>
            )}
          </>
        )}
      </Card>
    </>
  );
}
