import type { ReactNode } from 'react';
import ui from './workspaceUi.less';

export default function SearchHighlight({ text, query }: { text?: string | null; query: string }) {
  const value = text || '—';
  const needle = query.trim().toLocaleLowerCase();
  if (!needle || !text) return <>{value}</>;
  const normalized = value.toLocaleLowerCase();
  const parts: ReactNode[] = [];
  let cursor = 0;
  let index = normalized.indexOf(needle);
  while (index !== -1) {
    parts.push(value.slice(cursor, index));
    parts.push(<span className={ui.searchMatch} key={index}>{value.slice(index, index + needle.length)}</span>);
    cursor = index + needle.length;
    index = normalized.indexOf(needle, cursor);
  }
  parts.push(value.slice(cursor));
  return <>{parts}</>;
}
