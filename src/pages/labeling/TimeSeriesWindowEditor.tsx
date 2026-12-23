import InstructionNote from './InstructionNote';
import { annotationId } from '@/services/annotationId.mjs';
import { useSaveNotification } from './useSaveNotification';
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  InputNumber,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import type { PointerEvent as ReactPointerEvent, ReactNode, SetStateAction } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import type { AssistantEditor } from './AnnotationAssistant';
import EnergyReferencePanel, { type EnergyRules } from './EnergyReferencePanel';
import { energyDataIssues } from './energyDataIssues';

type SeriesTask = {
  id?: string;
  data?: {
    series?: { time?: number[]; value?: (number | null)[]; unit?: string };
    stationKey?: string;
    dateLocal?: string;
    timezone?: string;
    unit?: string;
    dailyKwh?: number | null;
    enterpriseKey?: string;
    stationLevel?: string;
    dayEnd?: number;
    historySummary?: any;
    [key: string]: unknown;
  };
  meta?: { displayName?: string };
};
type TimeWindow = {
  id: string;
  startTime: number;
  endTime: number;
  labelId: string;
  kind: 'DAY' | 'POINT' | 'INTERVAL';
};
export type WindowResult = { schemaVersion: string; windows: TimeWindow[]; notes?: string; confidence?: number | null };

export default function TimeSeriesWindowEditor({
  path,
  result,
  resultSchemaVersion,
  labels = [],
  readOnly = false,
  previewOnly = false,
  allowEmpty = false,
  instructions,
  instructionsDisplay,
  energyRules,
  navigation,
  footerActions,
  renderAssistant,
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
  instructionsDisplay?: 'expanded' | 'collapsed' | 'plain';
  energyRules?: EnergyRules;
  navigation?: ReactNode;
  footerActions?: ReactNode;
  renderAssistant?: (content: ReactNode, editor: AssistantEditor) => ReactNode;
  onSave?: (value: WindowResult, done: boolean) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
}) {
  const editable = !readOnly && !previewOnly;
  const [task, setTask] = useState<SeriesTask>();
  const [error, setError] = useState('');
  const [windows, setWindows] = useState<TimeWindow[]>(result?.windows || []);
  const schemaVersion = resultSchemaVersion || result?.schemaVersion || '1.0.0';
  const [annotationKind, setAnnotationKind] = useState<'DAY' | 'POINT' | 'INTERVAL'>('INTERVAL');
  const [notes, setNotes] = useState(result?.notes || '');
  const [confidence, setConfidence] = useState<number | null>(result?.confidence ?? null);
  const [selectedLabel, setSelectedLabel] = useState(labels[0]?.id || '');
  const [selection, setSelection] = useState<[number, number]>();
  const [saving, setSaving] = useState(false);
  const saveNotification = useSaveNotification();
  const editState = useRef({ dirty: false, saving: false, version: 0 });
  const [hoverIndex, setHoverIndex] = useState<number>();
  const [dragging, setDragging] = useState(false);
  const drag = useRef<
    | {
        pointerId: number;
        start: number;
        previous?: [number, number];
      }
    | undefined
  >(undefined);
  const times = task?.data?.series?.time || [];
  const values = task?.data?.series?.value || [];
  const minTime = times[0] || 0;
  const maxTime = times.length ? task?.data?.dayEnd || times[0] + 86_400_000 : times[times.length - 1] || 1;
  const boundaries = times.length ? [...times, maxTime] : times;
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
          data: context.data || (context.series ? context : undefined),
        }) as SeriesTask;
        if (schemaVersion !== '1.0.0') throw new Error('样本不是当前能耗时序第一版，无法使用本编辑器标注。');
        const issue = energyDataIssues(next?.data || {}).find((item) => item.severity === 'error');
        if (issue) throw new Error(`${issue.message}${issue.detail}`);
        setTask(next);
      })
      .catch((reason) => {
        if (!abort.signal.aborted) setError(describeLabelingError(reason));
      });
    return () => abort.abort();
  }, [path, schemaVersion]);

  useEffect(() => {
    setWindows(result?.windows || []);
    setNotes(result?.notes || '');
    setConfidence(result?.confidence ?? null);
    setAnnotationKind('INTERVAL');
    // 切换样本或收到已保存结果时，重建当前编辑基线。
    editState.current.dirty = false;
    setSelection(undefined);
    setHoverIndex(undefined);
    setDragging(false);
    drag.current = undefined;
  }, [path, result]);

  useEffect(() => {
    // 离开检查直接读取同步状态，避免添加窗口后仍读到上一轮渲染的状态。
    onGuard?.(
      () =>
        !editState.current.saving &&
        (!editState.current.dirty ||
          window.confirm('当前窗口修改尚未保存，确认离开？')),
    );
    return () => onGuard?.(() => true);
  }, [onGuard]);

  const plot = { left: 68, right: 876, top: 36, bottom: 278 };
  const x = (time: number): number =>
    plot.left + ((time - minTime) / range) * (plot.right - plot.left);
  const known = values.filter(
    (value): value is number =>
      typeof value === 'number' && Number.isFinite(value),
  );
  const low = Math.min(0, ...known);
  const high = Math.max(1, ...known);
  const y = (value: number): number =>
    plot.bottom - ((value - low) / (high - low)) * (plot.bottom - plot.top);
  const energySeries = !!(task?.data?.stationKey && task.data.dateLocal);
  const unit =
    task?.data?.series?.unit || task?.data?.unit || (energySeries ? 'kWh' : '');
  const timeZone =
    task?.data?.timezone || (energySeries ? 'Asia/Shanghai' : undefined);
  const timeFormatters = useMemo(() => {
    const common: Intl.DateTimeFormatOptions = {
      timeZone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    };
    return {
      full: new Intl.DateTimeFormat('zh-CN', {
        ...common,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        second: '2-digit',
      }),
      axis: new Intl.DateTimeFormat('zh-CN', {
        ...common,
        ...(range < 60_000 ? { second: '2-digit' } : {}),
        ...(range >= 86_400_000 ? { month: '2-digit', day: '2-digit' } : {}),
      }),
    };
  }, [timeZone, range]);
  const numberFormatter = useMemo(
    () => new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 6 }),
    [],
  );
  const formatTime = (time: number, full = false): string =>
    (full ? timeFormatters.full : timeFormatters.axis).format(time);
  const formatValue = (value: number): string => numberFormatter.format(value);
  // 缺测处断开曲线，避免将缺失时段画成连续读数。
  const segments: string[] = [];
  let segment: string[] = [];
  for (const { time, value } of points) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      segment.push(`${x(time)},${y(value)}`);
    } else if (segment.length) {
      segments.push(segment.join(' '));
      segment = [];
    }
  }
  if (segment.length) segments.push(segment.join(' '));
  const tickStep = Math.max(1, Math.ceil((times.length - 1) / 8));
  const timeTicks = times.filter(
    (_, index) => index % tickStep === 0 || index === times.length - 1,
  );
  if (times.length) timeTicks.push(maxTime);
  // 时间刻度按实际时间间隔定位；距离上一刻度过近时仅保留最后一个端点。
  if (
    timeTicks.length > 2 &&
    x(timeTicks.at(-1)!) - x(timeTicks.at(-2)!) < 48
  ) {
    timeTicks.splice(-2, 1);
  }
  const indexAt = (event: ReactPointerEvent<SVGSVGElement>): number => {
    const rect = event.currentTarget.getBoundingClientRect();
    const scale = Math.min(
      rect.width / 900,
      (rect.height || (rect.width * 340) / 900) / 340,
    );
    const localX =
      (event.clientX - rect.left - (rect.width - scale * 900) / 2) / scale;
    const ratio = Math.max(
      0,
      Math.min(1, (localX - plot.left) / (plot.right - plot.left)),
    );
    const time = minTime + ratio * range;
    let left = 0;
    let right = boundaries.length - 1;
    while (left < right) {
      const middle = Math.floor((left + right) / 2);
      if (boundaries[middle] < time) left = middle + 1;
      else right = middle;
    }
    return left > 0 && time - boundaries[left - 1] <= boundaries[left] - time
      ? left - 1
      : left;
  };
  const updateSelection = (end: number): void => {
    if (!drag.current) return;
    if (annotationKind === 'DAY') { setSelection([minTime, maxTime]); return; }
    if (annotationKind === 'POINT') {
      const point = Math.min(end, times[times.length - 1]);
      setSelection([point, point]); return;
    }
    const start = drag.current.start;
    setSelection(start <= end ? [start, end] : [end, start]);
  };
  const cancelDrag = (): void => {
    if (!drag.current) return;
    setSelection(drag.current.previous);
    drag.current = undefined;
    setDragging(false);
  };
  const hoverPoint = hoverIndex === undefined ? undefined : points[hoverIndex];
  const hoverX = hoverPoint ? x(hoverPoint.time) : 0;
  const updateWindows = (next: SetStateAction<TimeWindow[]>) => {
    editState.current.version += 1;
    editState.current.dirty = true;
    setWindows(next);
  };

  const prepareSuggestion: AssistantEditor['prepareSuggestion'] = (result) => {
    if (result.schemaVersion !== schemaVersion || !Array.isArray(result.windows) ||
        result.windows.length > 10_000) {
      throw new Error('时序建议与当前标注格式不符');
    }
    const suggested = result.windows as TimeWindow[];
    const allowedTimes = new Set(boundaries);
    const allowedLabels = new Set(labels.map(({ id }) => id));
    const ids = new Set<string>();
    for (const window of suggested) {
      if (!window || typeof window.id !== 'string' || !window.id.trim() || ids.has(window.id) ||
          !Number.isSafeInteger(window.startTime) || !Number.isSafeInteger(window.endTime) ||
          (window.kind === 'POINT' ? window.startTime !== window.endTime : window.startTime >= window.endTime) || !allowedTimes.has(window.startTime) ||
          !allowedTimes.has(window.endTime) || !allowedLabels.has(window.labelId)) {
        throw new Error('建议包含无效的窗口时间或标签');
      }
      if ((window.startTime === maxTime ||
          !['DAY', 'POINT', 'INTERVAL'].includes(window.kind || '') ||
          (window.kind === 'DAY' && (window.startTime !== minTime || window.endTime !== maxTime)) ||
          (window.kind === 'INTERVAL' && window.startTime === minTime && window.endTime === maxTime)))
        throw new Error('能耗建议的整日、单点或区间类型与时间边界不符');
      ids.add(window.id);
    }
    if (!suggested.length) return null;
    if ((suggested.filter((window) => window.kind === 'DAY').length !== 1 ||
        typeof result.notes !== 'string' || !result.notes.trim() || typeof result.confidence !== 'number' ||
        !Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1))
      throw new Error('能耗建议须包含一个整日主标签、说明和有效置信度');
    return {
      description: suggested.length + ' 个时序窗口',
      apply: () => {
        updateWindows(suggested);
        setNotes(result.notes as string);
        setConfidence(result.confidence as number);
        setSelection(undefined);
        setError('');
      },
    };
  };

  const addWindow = () => {
    if (!editable || editState.current.saving || dragging || !selection) return;
    // 在清空选区前保存范围，生成标识时的异常由当前操作捕获。
    const [startTime, endTime] = selection;
    if (
      !Number.isFinite(startTime) ||
      !Number.isFinite(endTime) ||
      (annotationKind === 'POINT' ? startTime !== endTime || startTime === maxTime : startTime >= endTime)
    ) {
      setError('请在曲线上选择有效的时间范围后再添加窗口');
      return;
    }
    if (!labels.some((label) => label.id === selectedLabel)) {
      setError('请先选择当前标注规范中的窗口标签');
      return;
    }
    try {
      if (annotationKind === 'DAY' && windows.some((window) => window.kind === 'DAY')) {
        setError('已经添加整日主标签，请先删除原标签再更换'); return;
      }
      if (annotationKind === 'INTERVAL' && startTime === minTime && endTime === maxTime) {
        setError('全天范围请使用整日主标签'); return;
      }
      const nextWindow: TimeWindow = {
        id: annotationId(),
        startTime,
        endTime,
        labelId: selectedLabel,
        kind: annotationKind,
      };
      updateWindows((current) => [...current, nextWindow]);
      setSelection(undefined);
      setError('');
    } catch (reason) {
      setError(`添加窗口失败：${describeLabelingError(reason)}`);
    }
  };

  const save = async (done: boolean) => {
    if (!onSave || !editable || editState.current.saving || dragging) return;
    if (done && !windows.length && !allowEmpty) {
      setError('至少添加一个时间窗口后才能完成标注');
      return;
    }
    if (done && (!notes.trim() || confidence === null ||
        (windows.filter((window) => window.kind === 'DAY').length !== 1 && !(allowEmpty && windows.length === 0)))) {
      setError('请添加一个整日主标签，并填写判定说明和置信度'); return;
    }
    editState.current.version += 1;
    editState.current.saving = true;
    setSaving(true);
    setError('');
    try {
      await onSave({ schemaVersion, windows, notes: notes.trim(), confidence }, done);
      editState.current.dirty = false;
      saveNotification.saved(done);
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      editState.current.saving = false;
      setSaving(false);
    }
  };

  const content = (
    <>
      {navigation}
      <Card
        title={
          task?.meta?.displayName ||
          (previewOnly ? '时序曲线预览' : '时序窗口标注')
        }
      >
        <InstructionNote text={instructions} display={instructionsDisplay || 'plain'} />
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
            {<EnergyReferencePanel input={task.data || {}} rules={energyRules} />}
            <Space wrap style={{ marginBottom: 12 }}>
              <Tag>{times.length} 个时间点</Tag>
              <Tag>{formatTime(minTime, true)}</Tag>
              <Tag>{formatTime(maxTime, true)}</Tag>
              {energySeries && <Tag>北京时间 · 能耗（{unit}）</Tag>}
              {!previewOnly && (
                <Typography.Text type="secondary">
                  {readOnly
                    ? '只读查看曲线及已有标注区间。'
                    : '在曲线上拖动选择窗口，再选择标签并添加。'}
                </Typography.Text>
              )}
            </Space>
            <div
              style={{
                width: '100%',
                overflowX: 'auto',
                background: '#f6f8fc',
                borderRadius: 8,
              }}
            >
              <div style={{ minWidth: 640, maxWidth: 1200, margin: '0 auto' }}>
                <svg
                  viewBox="0 0 900 340"
                  role="img"
                  aria-label={
                    previewOnly
                      ? '时序曲线预览'
                      : editable
                        ? '时序曲线，拖动选择时间窗口'
                        : '时序曲线及标注区间'
                  }
                  style={{
                    width: '100%',
                    height: 'auto',
                    display: 'block',
                    touchAction: editable ? 'none' : 'auto',
                    cursor: editable && !saving ? 'crosshair' : 'default',
                    userSelect: 'none',
                  }}
                  onPointerDown={
                    editable
                      ? (event) => {
                          if (
                            saving ||
                            drag.current ||
                            event.button !== 0 ||
                            !event.isPrimary
                          )
                            return;
                          const index = indexAt(event);
                          editState.current.version += 1;
                          drag.current = {
                            pointerId: event.pointerId,
                            start: boundaries[index],
                            previous: selection,
                          };
                          setHoverIndex(Math.min(index, times.length - 1));
                          setSelection(annotationKind === 'DAY' ? [minTime, maxTime] : [boundaries[index], boundaries[index]]);
                          setDragging(true);
                          event.currentTarget.setPointerCapture(
                            event.pointerId,
                          );
                        }
                      : undefined
                  }
                  onPointerMove={(event) => {
                    if (
                      drag.current &&
                      drag.current.pointerId !== event.pointerId
                    )
                      return;
                    const index = indexAt(event);
                    setHoverIndex(Math.min(index, times.length - 1));
                    if (editable && !saving) updateSelection(boundaries[index]);
                  }}
                  onPointerLeave={() => {
                    if (!drag.current) setHoverIndex(undefined);
                  }}
                  onPointerUp={
                    editable
                      ? (event) => {
                          if (
                            !drag.current ||
                            drag.current.pointerId !== event.pointerId
                          )
                            return;
                          updateSelection(boundaries[indexAt(event)]);
                          drag.current = undefined;
                          setDragging(false);
                          if (
                            event.currentTarget.hasPointerCapture(
                              event.pointerId,
                            )
                          ) {
                            event.currentTarget.releasePointerCapture(
                              event.pointerId,
                            );
                          }
                        }
                      : undefined
                  }
                  onPointerCancel={
                    editable
                      ? (event) => {
                          if (drag.current?.pointerId === event.pointerId)
                            cancelDrag();
                        }
                      : undefined
                  }
                  onLostPointerCapture={
                    editable
                      ? (event) => {
                          if (drag.current?.pointerId === event.pointerId)
                            cancelDrag();
                        }
                      : undefined
                  }
                >
                  <title>
                    {task.meta?.displayName || '时序曲线'}，横轴为时间，纵轴为
                    {unit ? `能耗（${unit}）` : '数值'}
                  </title>
                  {Array.from({ length: 5 }, (_, index) => {
                    const value = low + ((high - low) * index) / 4;
                    return (
                      <g key={`value-${index}`} aria-label="数值刻度">
                        <line
                          x1={plot.left}
                          x2={plot.right}
                          y1={y(value)}
                          y2={y(value)}
                          stroke="#e1e7ef"
                        />
                        <text
                          x={plot.left - 9}
                          y={y(value) + 4}
                          textAnchor="end"
                          fontSize="11"
                          fill="#61748b"
                        >
                          {formatValue(value)}
                        </text>
                      </g>
                    );
                  })}
                  <text x={plot.left} y="20" fontSize="12" fill="#61748b">
                    {unit
                      ? `${energySeries ? '能耗' : '数值'}（${unit}）`
                      : '数值'}
                  </text>
                  <path
                    d={`M${plot.left} ${plot.top} V${plot.bottom} H${plot.right}`}
                    fill="none"
                    stroke="#98a2b3"
                  />
                  {timeTicks.map((time) => (
                    <g key={time} aria-label="时间刻度">
                      <line
                        x1={x(time)}
                        x2={x(time)}
                        y1={plot.bottom}
                        y2={plot.bottom + 5}
                        stroke="#98a2b3"
                      />
                      <text
                        x={x(time)}
                        y={plot.bottom + 21}
                        textAnchor="middle"
                        fontSize="11"
                        fill="#61748b"
                      >
                        {formatTime(time)}
                      </text>
                    </g>
                  ))}
                  <text
                    x={plot.right}
                    y="326"
                    textAnchor="end"
                    fontSize="11"
                    fill="#61748b"
                  >
                    {energySeries ? '时间（北京时间）' : '时间'}
                  </text>
                  {!previewOnly &&
                    windows.map((window) => (
                      <rect
                        key={window.id}
                        aria-label="已添加标注区间"
                        x={x(window.startTime)}
                        y={plot.top}
                        width={Math.max(
                          2,
                          x(window.endTime) - x(window.startTime),
                        )}
                        height={plot.bottom - plot.top}
                        fill="#526fe522"
                        stroke="#526fe5"
                      />
                    ))}
                  {!previewOnly && selection && (
                    <rect
                      aria-label="当前选区"
                      x={x(selection[0])}
                      y={plot.top}
                      width={Math.max(2, x(selection[1]) - x(selection[0]))}
                      height={plot.bottom - plot.top}
                      fill="#16a08533"
                      stroke="#16a085"
                      strokeDasharray="5 3"
                    />
                  )}
                  {segments.map((points, index) => (
                    <polyline
                      key={index}
                      points={points}
                      fill="none"
                      stroke="#2447b8"
                      strokeWidth="2"
                    />
                  ))}
                  {points.length <= 100 &&
                    points.map(
                      (point, index) =>
                        typeof point.value === 'number' &&
                        Number.isFinite(point.value) && (
                          <circle
                            key={point.time}
                            cx={x(point.time)}
                            cy={y(point.value)}
                            r="2.5"
                            fill="#2447b8"
                            stroke="#fff"
                            aria-label={`时间点 ${index + 1}`}
                          />
                        ),
                    )}
                  {hoverPoint && (
                    <g pointerEvents="none" aria-label="时间点详情">
                      <line
                        x1={hoverX}
                        x2={hoverX}
                        y1={plot.top}
                        y2={plot.bottom}
                        stroke="#7287aa"
                        strokeDasharray="3 3"
                      />
                      {typeof hoverPoint.value === 'number' &&
                        Number.isFinite(hoverPoint.value) && (
                          <circle
                            cx={hoverX}
                            cy={y(hoverPoint.value)}
                            r="4"
                            fill="#2447b8"
                            stroke="#fff"
                          />
                        )}
                      <g
                        transform={`translate(${Math.max(plot.left, Math.min(hoverX + 12, plot.right - 236))}, ${plot.top + 8})`}
                      >
                        <rect
                          width="236"
                          height="52"
                          rx="6"
                          fill="#fff"
                          stroke="#ccd7e6"
                        />
                        <text x="10" y="20" fontSize="12" fill="#243b53">
                          {formatTime(hoverPoint.time, true)}
                        </text>
                        <text x="10" y="40" fontSize="12" fill="#243b53">
                          {typeof hoverPoint.value === 'number' &&
                          Number.isFinite(hoverPoint.value)
                            ? `${energySeries ? '能耗' : '数值'}：${formatValue(hoverPoint.value)}${unit ? ` ${unit}` : ''}`
                            : '缺测'}
                        </text>
                      </g>
                    </g>
                  )}
                </svg>
              </div>
            </div>
            {!previewOnly && selection && (
              <div
                role="status"
                aria-label="选区时间范围"
                style={{ marginTop: 12, color: '#087f75' }}
              >
                {dragging ? '正在选择' : '已选时间范围'}：
                {formatTime(selection[0], true)} —{' '}
                {formatTime(selection[1], true)}
                {selection[0] === selection[1] && !(annotationKind === 'POINT')
                  ? '（请拖动到另一个时间点）'
                  : ''}
              </div>
            )}
            {!previewOnly && (
              <Space wrap style={{ marginTop: 12 }}>
                {<>
                  <Select aria-label="标注范围类型" disabled={!editable || saving || dragging} value={annotationKind}
                    options={[{ value: 'DAY', label: '整日主标签' }, { value: 'POINT', label: '异常小时点' }, { value: 'INTERVAL', label: '异常区间' }]}
                    onChange={(kind) => { setAnnotationKind(kind); setSelection(kind === 'DAY' ? [minTime, maxTime] : undefined); }} />
                  <Button disabled={!editable || saving || dragging} onClick={() => {
                    setAnnotationKind('DAY'); setSelection([minTime, maxTime]);
                  }}>选择全天</Button>
                </>}
                <Select
                  aria-label="窗口标签"
                  disabled={!editable || saving}
                  style={{ minWidth: 220 }}
                  value={selectedLabel || undefined}
                  placeholder="选择窗口标签"
                  onChange={(label) => { editState.current.version += 1; setSelectedLabel(label); }}
                  options={labels.map((label) => ({
                    value: label.id,
                    label: label.name,
                  }))}
                />
                <Button
                  disabled={
                    !editable ||
                    saving ||
                    dragging ||
                    !selection ||
                    (selection[0] === selection[1] && !(annotationKind === 'POINT')) ||
                    !selectedLabel
                  }
                  onClick={addWindow}
                >
                  添加窗口
                </Button>
              </Space>
            )}
            {!previewOnly &&
              (windows.length ? (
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
                        {<Tag>{window.kind === 'DAY' ? '整日主标签' : window.kind === 'POINT' ? '异常小时点' : '异常区间'}</Tag>}
                        {formatTime(window.startTime, true)} —{' '}
                        {formatTime(window.endTime, true)}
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
                            updateWindows((current) =>
                              current.filter((item) => item.id !== window.id),
                            );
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
            {!previewOnly && <section aria-label="能耗判定说明" style={{ marginTop: 16 }}>
              <Typography.Paragraph strong>判定说明</Typography.Paragraph>
              <Input.TextArea aria-label="能耗标注说明" value={notes} disabled={!editable || saving} maxLength={4000} rows={3}
                placeholder="说明数值依据、生产背景或无法判断的原因"
                onChange={(event) => { editState.current.dirty = true; editState.current.version += 1; setNotes(event.target.value); }} />
              <Space style={{ marginTop: 8 }}>置信度（0—1）
                <InputNumber aria-label="能耗标注置信度" min={0} max={1} step={0.05} value={confidence} disabled={!editable || saving}
                  onChange={(value) => { editState.current.dirty = true; editState.current.version += 1; setConfidence(value); }} />
              </Space>
            </section>}
            {editable && (
              <Space style={{ marginTop: 16 }}>
                <Button
                  disabled={saving || dragging}
                  loading={saving}
                  onClick={() => void save(false)}
                >
                  保存草稿
                </Button>
                <Button
                  type="primary"
                  disabled={
                    saving || dragging || (!allowEmpty && windows.length === 0)
                  }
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
  if (!renderAssistant) return content;
  const disabled = !editable || !task || saving || dragging;
  return renderAssistant(content, {
    disabled,
    readEditor: () => ({
      blocked: disabled || editState.current.saving || Boolean(drag.current),
      editVersion: editState.current.version,
      hasWork: editState.current.dirty || windows.length > 0 || Boolean(notes.trim()),
    }),
    prepareSuggestion,
  });
}
