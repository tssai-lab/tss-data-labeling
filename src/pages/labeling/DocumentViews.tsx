import { Alert, Button, Input, Segmented, Space, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import { escapePointer, type Entity, type RecordInput } from './recordEditing';
import {
  sourceRanges,
  sourceSelection,
  type SourceField,
} from './recordSource.mjs';
import styles from './recordWorkbench.less';

type Source = {
  raw: string;
  format: string;
  inputHash: string;
  fields: SourceField[];
};
export default function DocumentViews({
  input,
  path,
  entities,
  renderLeaf,
  onSelection,
  onError,
}: {
  input: RecordInput;
  path: string;
  entities: Entity[];
  renderLeaf: (path: string, value: unknown) => ReactNode;
  onSelection: (value: { path: string; start: number; end: number }) => void;
  onError: (error: string) => void;
}) {
  const [source, setSource] = useState<Source>();
  const [sourceError, setSourceError] = useState('');
  const [retry, setRetry] = useState(0);
  const [query, setQuery] = useState('');
  const [located, setLocated] = useState<string>();
  const [expanded, setExpanded] = useState<Set<string>>(new Set(['']));
  const [tab, setTab] = useState<string | number>('树形');
  const tree = useRef<HTMLElement>(null),
    raw = useRef<HTMLPreElement>(null);
  useEffect(() => {
    const abort = new AbortController();
    setSource(undefined);
    setSourceError('');
    setLocated(undefined);
    setExpanded(new Set(['']));
    void labelingJson<Source>(path.replace(/\/data$/, '/source-view'), {
      signal: abort.signal,
    })
      .then((value) => {
        if (value.inputHash !== input.inputHash)
          throw new Error('原文与样本版本不一致，请重新读取');
        setSource(value);
      })
      .catch((reason) => {
        if (!abort.signal.aborted)
          setSourceError(describeLabelingError(reason));
      });
    return () => abort.abort();
  }, [path, input.inputHash, retry]);
  useEffect(() => {
    if (located === undefined) return;
    tree.current
      ?.querySelector<HTMLElement>(`[data-node-path="${CSS.escape(located)}"]`)
      ?.scrollIntoView({ block: 'nearest' });
    (
      raw.current?.querySelector('[data-located="true"]') ||
      raw.current?.querySelector('mark')
    )?.scrollIntoView({ block: 'nearest' });
  }, [located, expanded]);
  const locate = (pointer: string) => {
    if (
      pointer !== '' &&
      (!pointer.startsWith('/') || /~(?![01])/.test(pointer))
    ) {
      onError('路径须使用 JSON Pointer，例如 /order/items/0/name');
      return;
    }
    let node = input.record;
    try {
      for (const token of pointer === '' ? [] : pointer.slice(1).split('/')) {
        const key = token.replace(/~1/g, '/').replace(/~0/g, '~');
        if (!node || typeof node !== 'object' || !Object.hasOwn(node, key))
          throw new Error();
        node = (node as Record<string, unknown>)[key];
      }
      const ancestors = [''];
      let current = '';
      for (const token of pointer.slice(1).split('/')) {
        current += `/${token}`;
        ancestors.push(current);
      }
      setExpanded((previous) => new Set([...previous, ...ancestors]));
      setLocated(pointer);
      onError('');
    } catch {
      onError(`路径不存在：${pointer}`);
    }
  };
  const nodeView = (
    value: unknown,
    pointer: string,
    name: string,
  ): ReactNode => {
    const entries =
      value && typeof value === 'object' ? Object.entries(value) : [];
    const container = value !== null && typeof value === 'object';
    const xmlName =
      !Array.isArray(value) &&
      container &&
      typeof (value as Record<string, unknown>).tag === 'string'
        ? ` <${(value as Record<string, unknown>).tag}>`
        : '';
    const title = (
      <Space wrap size={4}>
        <Typography.Text strong>
          {name}
          {xmlName}
        </Typography.Text>
        <Typography.Text code>{pointer || '根节点'}</Typography.Text>
        <Button
          size="small"
          type="text"
          aria-label={`复制路径 ${pointer || '根节点'}`}
          onClick={(event) => {
            event.preventDefault();
            void navigator.clipboard.writeText(pointer);
          }}
        >
          复制路径
        </Button>
      </Space>
    );
    if (container)
      return (
        <details
          key={pointer}
          className={`${styles.treeNode} ${located === pointer ? styles.located : ''}`}
          data-node-path={pointer}
          open={expanded.has(pointer)}
          onToggle={(event) => {
            const open = event.currentTarget.open;
            setExpanded((old) => {
              if (old.has(pointer) === open) return old;
              const next = new Set(old);
              open ? next.add(pointer) : next.delete(pointer);
              return next;
            });
          }}
        >
          <summary
            onClick={() => {
              setQuery(pointer);
              setLocated(pointer);
            }}
          >
            {title}
            <Tag>
              {Array.isArray(value)
                ? `${entries.length} 项`
                : `${entries.length} 个字段`}
            </Tag>
          </summary>
          {entries.map(([key, child]) =>
            nodeView(child, `${pointer}/${escapePointer(key)}`, key),
          )}
          {!entries.length && (
            <Typography.Text type="secondary">空节点</Typography.Text>
          )}
        </details>
      );
    return (
      <div
        key={pointer}
        data-node-path={pointer}
        className={`${styles.leaf} ${located === pointer ? styles.located : ''}`}
        onFocusCapture={() => {
          setQuery(pointer);
          setLocated(pointer);
        }}
      >
        {title}
        {renderLeaf(pointer, value)}
      </div>
    );
  };
  const ranges = source
    ? entities.flatMap((entity) => sourceRanges(source.fields, entity))
    : [];
  const field = source?.fields.find((item) => item.path === located);
  if (field) ranges.push({ start: field.rawStart, end: field.rawEnd });
  const merged = ranges
    .sort((a, b) => a.start - b.start)
    .reduce<{ start: number; end: number }[]>((all, item) => {
      const previous = all[all.length - 1];
      if (previous && item.start <= previous.end)
        previous.end = Math.max(previous.end, item.end);
      else all.push({ ...item });
      return all;
    }, []);
  const highlighted: ReactNode[] = [];
  let last = 0;
  if (source) {
    for (const range of merged) {
      highlighted.push(
        source.raw.slice(last, range.start),
        <mark
          key={`${range.start}:${range.end}`}
          data-located={
            !!field &&
            range.start <= field.rawStart &&
            range.end >= field.rawEnd
          }
        >
          {source.raw.slice(range.start, range.end)}
        </mark>,
      );
      last = range.end;
    }
    highlighted.push(source.raw.slice(last));
  }
  const selectRaw = () => {
    const selection = window.getSelection();
    if (
      !source ||
      !raw.current ||
      !selection?.rangeCount ||
      selection.isCollapsed
    )
      return;
    const range = selection.getRangeAt(0);
    if (
      !raw.current.contains(range.startContainer) ||
      !raw.current.contains(range.endContainer)
    )
      return;
    const prefix = document.createRange();
    prefix.selectNodeContents(raw.current);
    prefix.setEnd(range.startContainer, range.startOffset);
    const start = prefix.toString().length,
      end = start + range.toString().length;
    try {
      const selected = sourceSelection(source.fields, start, end);
      onSelection(selected);
      locate(selected.path);
    } catch (reason) {
      onError(reason instanceof Error ? reason.message : '选区无效');
    }
  };
  return (
    <section>
      <Space.Compact style={{ width: '100%', marginBottom: 16 }}>
        <Input
          aria-label="定位字段路径"
          placeholder="输入路径定位，例如 /order/items/0/name；留空定位根节点"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onPressEnter={() => locate(query)}
        />
        <Button onClick={() => locate(query)}>定位</Button>
      </Space.Compact>
      <div className={styles.smallTabs}>
        <Segmented options={['树形', '原文']} value={tab} onChange={setTab} />
      </div>
      <div className={styles.documentGrid}>
        <section
          ref={tree}
          className={`${styles.treePanel} ${tab !== '树形' ? styles.mobileHidden : ''}`}
          aria-label="文档树"
        >
          <Typography.Title level={5}>树形结构</Typography.Title>
          {nodeView(input.record, '', '文档')}
        </section>
        <section
          className={`${styles.sourcePanel} ${tab !== '原文' ? styles.mobileHidden : ''}`}
          aria-label="原文视图"
        >
          <Typography.Title level={5}>
            原文 {source?.format.toUpperCase()}
          </Typography.Title>
          {sourceError ? (
            <Alert
              type="error"
              message={sourceError}
              action={
                <Button onClick={() => setRetry((n) => n + 1)}>重试</Button>
              }
            />
          ) : !source ? (
            <Typography.Text type="secondary">正在读取原文映射</Typography.Text>
          ) : (
            <pre ref={raw} className={styles.sourceText} onMouseUp={selectRaw}>
              {highlighted}
            </pre>
          )}
        </section>
      </div>
    </section>
  );
}
