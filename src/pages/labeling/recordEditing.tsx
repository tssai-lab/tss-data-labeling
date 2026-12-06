import { Alert, Button, Input, Space, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';

export type Label = { id: string; name: string };
export type Entity = {
  id: string;
  path: string;
  start: number;
  end: number;
  labelId: string;
};
export type Relation = { from: string; to: string; labelId: string };
export type RecordResult = {
  schemaVersion: string;
  entities: Entity[];
  relations: Relation[];
  notes?: string;
};
export type RangeMark = {
  id: string;
  scope: 'row' | 'cells';
  paths: string[];
  labelId: string;
};
export type RangeResult = {
  schemaVersion: string;
  marks: RangeMark[];
  notes?: string;
};
export type RecordInput = {
  sampleId: string;
  inputHash: string;
  record: unknown;
  sourceResourceId: string;
  sourcePath: string;
  sourceRow: number;
  sheet?: string;
  columns?: string[];
  displayName?: string;
};
export type RecordEditorProps = {
  path: string;
  mode?: 'entity' | 'relation';
  result?: Partial<RecordResult & RangeResult>;
  resultSchemaId: string;
  entityLabels?: readonly Label[];
  relationLabels?: readonly Label[];
  instructions?: string;
  readOnly?: boolean;
  allowEmpty?: boolean;
  navigation?: ReactNode;
  footerActions?: ReactNode;
  onSave?: (
    result: RecordResult | RangeResult,
    done: boolean,
    inputHash?: string,
  ) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
  onSampleChange?: (sampleId: string) => void;
};

export const escapePointer = (key: string) =>
  key.replace(/~/g, '~0').replace(/\//g, '~1');
export const fieldText = (value: unknown) =>
  value === null
    ? 'null'
    : typeof value === 'string'
      ? value
      : JSON.stringify(value);
export function fieldsOf(
  value: unknown,
  path = '',
): { path: string; value: unknown }[] {
  if (Array.isArray(value))
    return value.flatMap((item, index) => fieldsOf(item, `${path}/${index}`));
  if (value && typeof value === 'object')
    return Object.entries(value).flatMap(([key, item]) =>
      fieldsOf(item, `${path}/${escapePointer(key)}`),
    );
  return [{ path, value }];
}

export function useRecordInput(path: string) {
  const [input, setInput] = useState<RecordInput>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController();
    setInput(undefined);
    setError('');
    void labelingJson<RecordInput>(path, { signal: abort.signal })
      .then((value) => {
        if (!value || !Object.hasOwn(value, 'record'))
          throw new Error('样本不符合记录输入格式');
        setInput(value);
      })
      .catch((reason) => {
        if (!abort.signal.aborted) setError(describeLabelingError(reason));
      });
    return () => abort.abort();
  }, [path, retry]);
  return {
    input,
    inputError: error,
    retry: () => setRetry((value) => value + 1),
  };
}

export function useAnnotationDraft<T extends RecordResult | RangeResult>(
  initial: T,
  identity: string,
  props: RecordEditorProps,
) {
  const [value, setValue] = useState<T>(initial);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const latest = useRef(initial);
  latest.current = initial;
  const serialized = JSON.stringify(initial);
  useEffect(() => {
    setValue(latest.current);
    setDirty(false);
    setError('');
    setNotice('');
  }, [identity, serialized]);
  useEffect(() => {
    props.onGuard?.(
      () =>
        !saving &&
        (!props.onSave ||
          !dirty ||
          window.confirm('当前标注尚未保存，确认离开？')),
    );
    const warn = (event: BeforeUnloadEvent) => {
      if (props.onSave && (dirty || saving)) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener?.('beforeunload', warn);
    return () => {
      props.onGuard?.(() => true);
      window.removeEventListener?.('beforeunload', warn);
    };
  }, [dirty, saving, props.onGuard]);
  const update = (next: T) => {
    if (props.readOnly || saving) return;
    setValue(next);
    setDirty(true);
    setNotice('');
    setError('');
  };
  const save = async (done: boolean, inputHash?: string) => {
    if (props.readOnly || saving) return;
    setSaving(true);
    setError('');
    try {
      if (props.onSave) {
        await props.onSave(value, done, inputHash);
        setDirty(false);
        setNotice(done ? '标注已完成并保存' : '草稿已保存');
      } else setNotice('预览试标，不会写入任务结果');
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      setSaving(false);
    }
  };
  return { value, update, dirty, saving, error, setError, notice, save };
}

export function AnnotationInstructions({
  instructions,
}: {
  instructions?: string;
}) {
  return instructions?.trim() ? (
    <section className="annotation-instructions" aria-label="标注规范">
      <Typography.Text strong>标注规范</Typography.Text>
      <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
        {instructions}
      </Typography.Paragraph>
    </section>
  ) : null;
}
export function LabelDefinitionEditor({
  labels,
  onChange,
  disabled,
  title = '标签定义',
}: {
  labels: readonly Label[];
  onChange: (labels: Label[]) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <section>
      <Typography.Title level={5}>{title}</Typography.Title>
      <Space direction="vertical" style={{ width: '100%' }}>
        {labels.map((label, index) => (
          <Space key={label.id} wrap>
            <Input
              aria-label={`${title} ${index + 1}`}
              value={label.name}
              disabled={disabled}
              onChange={(event) =>
                onChange(
                  labels.map((item) =>
                    item.id === label.id
                      ? { ...item, name: event.target.value }
                      : item,
                  ),
                )
              }
            />
            <Button
              disabled={disabled}
              onClick={() =>
                onChange(labels.filter((item) => item.id !== label.id))
              }
            >
              删除
            </Button>
          </Space>
        ))}
        <Button
          disabled={disabled}
          onClick={() =>
            onChange([...labels, { id: crypto.randomUUID(), name: '' }])
          }
        >
          添加标签
        </Button>
      </Space>
    </section>
  );
}
export function DraftFeedback({
  error,
  notice,
}: {
  error?: string;
  notice?: string;
}) {
  return (
    <>
      {error && <Alert type="error" showIcon message={error} />}
      {notice && <Alert type="success" message={notice} />}
    </>
  );
}
