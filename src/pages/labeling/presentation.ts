import { formatDisplayDateTime } from '@/utils/formatDateTime';

/** Shared wording only; cursor endpoints do not imply a server-side total. */
export function specVersionName(versionNo?: number | null): string {
  return typeof versionNo === 'number' && Number.isInteger(versionNo) && versionNo > 0
    ? `第 ${versionNo} 版` : '规范版本未获取';
}

export function pageSummary(total: number, pageSize: number, range: [number, number], unit = '条记录'): string {
  const page = total ? Math.max(1, Math.ceil(range[0] / pageSize)) : 1;
  return `第 ${page} 页 · 共 ${total} ${unit} · 共 ${Math.max(1, Math.ceil(total / pageSize))} 页`;
}

export function completePagination(pageSize: number, unit = '条记录') {
  return { pageSize, showSizeChanger: false, hideOnSinglePage: false,
    showTotal: (total: number, range: [number, number]) => pageSummary(total, pageSize, range, unit) };
}

export function loadedPagination(loaded: number, hasMore: boolean) {
  return { ...completePagination(10),
    showTotal: (matched: number, range: [number, number]) =>
      `已加载 ${loaded} 条 · 匹配 ${matched} 条 · 第 ${matched ? Math.max(1, Math.ceil(range[0] / 10)) : 1} / ${Math.max(1, Math.ceil(matched / 10))} 页（已加载数据）${hasMore ? ' · 仍有更多记录' : ''}` };
}

export function labelingDateTime(value?: string | null): string {
  const formatted = formatDisplayDateTime(value);
  return formatted === '-' ? '时间未获取' : formatted;
}
