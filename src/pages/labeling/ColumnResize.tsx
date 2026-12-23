import { useRef, useState } from 'react';
import ui from './workspaceUi.less';

/** Bound initial widths by displayed text; users can enlarge any column. */
export function textColumnWidth(values: unknown[], min = 96, max = 360): number {
  return Math.min(max, Math.max(min, ...values.map((value) =>
    Array.from(String(value ?? '')).reduce((width, char) => width + (/[^\u0000-\u00ff]/.test(char) ? 14 : 8), 32))));
}

export function useColumnWidths() {
  const [widths, setWidths] = useState<Record<string, number>>({});
  return {
    columnWidth: (key: string, initial: number) => widths[key] ?? initial,
    resizeColumn: (key: string, width: number) => setWidths((current) => ({ ...current, [key]: width })),
  };
}

export function ColumnResizeHandle({ label, width, onResize }: {
  label: string; width: number; onResize: (width: number) => void;
}) {
  const start = useRef<{ x: number; width: number } | undefined>(undefined);
  const resize = (value: number) => onResize(Math.min(1600, Math.max(72, Math.round(value))));
  return <span className={ui.columnResizeHandle} role="separator" aria-orientation="vertical"
    aria-label={`调整${label}列宽`} aria-valuemin={72} aria-valuemax={1600} aria-valuenow={width}
    tabIndex={0} title="拖动调整列宽，方向键微调"
    onPointerDown={(event) => {
      if (event.button !== 0) return;
      event.preventDefault(); event.stopPropagation();
      start.current = { x: event.clientX, width: event.currentTarget.closest('th')?.getBoundingClientRect().width || width };
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={(event) => { if (start.current) resize(start.current.width + event.clientX - start.current.x); }}
    onPointerUp={(event) => {
      start.current = undefined;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    }}
    onPointerCancel={() => { start.current = undefined; }}
    onLostPointerCapture={() => { start.current = undefined; }}
    onClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault(); event.stopPropagation(); resize(width + (event.key === 'ArrowLeft' ? -16 : 16));
      }
    }} />;
}
