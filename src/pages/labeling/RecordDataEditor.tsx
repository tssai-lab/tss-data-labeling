import { annotationId } from '@/services/annotationId.mjs';
import { useSaveNotification } from './useSaveNotification';
import ui from './workspaceUi.less';
import { Alert, Button, Card, Input, Select, Space, Spin, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';

type Label = { id: string; name: string };
type Entity = { id: string; path: string; start: number; end: number; labelId: string };
type Relation = { from: string; to: string; labelId: string };
export type RecordResult = { schemaVersion: string; entities: Entity[]; relations: Relation[]; notes?: string };
type Field = { path: string; value: unknown };

function escapePointer(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

function fieldsOf(value: unknown, path = ''): Field[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => fieldsOf(item, `${path}/${index}`));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.flatMap(([key, item]) => fieldsOf(item, `${path}/${escapePointer(key)}`));
  }
  return [{ path: path || '/', value }];
}

function endpointValue(kind: 'entity' | 'field', value: string): string {
  return `${kind}:${value}`;
}

function endpointLabel(value: string, entities: Entity[], fields: Field[], labels: readonly Label[]): string {
  if (value.startsWith('entity:')) {
    const entity = entities.find((item) => item.id === value.slice(7));
    const field = entity && fields.find((item) => item.path === entity.path);
    const label = entity && labels.find((item) => item.id === entity.labelId)?.name;
    const text = field && typeof field.value === 'string' ? field.value.slice(entity!.start, entity!.end) : '';
    return `${label || '实体'}：${text}`;
  }
  const path = value.startsWith('field:') ? value.slice(6) : value;
  return fields.find((item) => item.path === path)?.path || path;
}

export default function RecordDataEditor({
  path,
  mode,
  result,
  resultSchemaId,
  entityLabels = [],
  relationLabels = [],
  instructions,
  readOnly = false,
  allowEmpty = false,
  navigation,
  footerActions,
  onSave,
  onGuard,
  compact = false,
}: {
  path: string;
  compact?: boolean;
  mode: 'entity' | 'relation';
  result?: Partial<RecordResult>;
  resultSchemaId: string;
  entityLabels?: readonly Label[];
  relationLabels?: readonly Label[];
  instructions?: string;
  readOnly?: boolean;
  allowEmpty?: boolean;
  navigation?: ReactNode;
  footerActions?: ReactNode;
  onSave?: (result: RecordResult, done: boolean) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
}) {
  const [input, setInput] = useState<any>();
  const [retryVersion, setRetryVersion] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const saveNotification = useSaveNotification();
  const [dirty, setDirty] = useState(false);
  const [selection, setSelection] = useState<{ path: string; start: number; end: number }>();
  const [entityLabelIds, setEntityLabelIds] = useState<Record<string, string>>({});
  const [relationLabelId, setRelationLabelId] = useState(relationLabels[0]?.id || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [value, setValue] = useState<RecordResult>({
    schemaVersion: resultSchemaId,
    entities: result?.entities || [],
    relations: result?.relations || [],
    notes: result?.notes || '',
  });
  const textareas = useRef<Record<string, HTMLTextAreaElement | null>>({});
  const fields = useMemo(() => fieldsOf(input?.record), [input?.record]);
  const selectableFields = fields.filter((field) => typeof field.value === 'string');

  useEffect(() => { setEntityLabelIds({}); setSelection(undefined); }, [path, resultSchemaId]);

  useEffect(() => {
    const abort = new AbortController();
    setInput(undefined);
    setError('');
    void labelingJson<any>(path, { signal: abort.signal })
      .then((response) => {
        if (!response || !Object.hasOwn(response, 'record')) throw new Error('样本不符合平台记录输入格式');
        setInput(response);
      })
      .catch((reason) => { if (!abort.signal.aborted) setError(describeLabelingError(reason)); });
    return () => abort.abort();
  }, [path, retryVersion]);

  useEffect(() => {
    setValue({
      schemaVersion: resultSchemaId,
      entities: result?.entities || [],
      relations: result?.relations || [],
      notes: result?.notes || '',
    });
    setDirty(false);
  }, [path, result, resultSchemaId]);

  useEffect(() => {
    onGuard?.(() => !saving && (!dirty || window.confirm('当前标注尚未保存，确认离开？')));
    return () => onGuard?.(() => true);
  }, [dirty, saving, onGuard]);

  const update = (next: RecordResult) => {
    setValue(next);
    setDirty(true);
  };
  const save = async (done: boolean) => {
    if (!onSave || readOnly || saving) return;
    if (done && !allowEmpty && mode === 'entity' && value.entities.length === 0) {
      setError('至少标注一个实体后才能完成');
      return;
    }
    if (done && !allowEmpty && mode === 'relation' && value.relations.length === 0) {
      setError('至少标注一个关系后才能完成');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const saved = { ...value, schemaVersion: resultSchemaId };
      await onSave(saved, done);
      setValue(saved);
      setDirty(false);
      saveNotification.saved(done);
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      setSaving(false);
    }
  };
  const addEntity = (field: Field) => {
    if (readOnly || saving) return;
    const textarea = textareas.current[field.path];
    const text = field.value;
    const labelId = entityLabelIds[field.path] || entityLabels[0]?.id;
    if (!textarea || typeof text !== 'string') {
      setError('请选择文本字段');
      return;
    }
    if (!labelId || !entityLabels.some((label) => label.id === labelId)) {
      setError('请先选择有效的实体类型');
      return;
    }
    const selected = selection?.path === field.path ? selection : undefined;
    const start = selected?.start ?? textarea.selectionStart;
    const end = selected?.end ?? textarea.selectionEnd;
    if (start >= end || start < 0 || end > text.length) {
      setError('先在文本中选中一个实体片段');
      return;
    }
    setError('');
    update({ ...value, entities: [...value.entities, {
      id: annotationId(), path: field.path, start, end, labelId,
    }] });
    setSelection(undefined);
  };
  const addRelation = () => {
    if (!relationLabelId || !from || !to || from === to) {
      setError('请选择不同的关系起点和终点');
      return;
    }
    const resolve = (endpoint: string) => endpoint.startsWith('entity:') ? endpoint.slice(7) : endpoint.slice(6);
    update({ ...value, relations: [...value.relations, { from: resolve(from), to: resolve(to), labelId: relationLabelId }] });
    setFrom('');
    setTo('');
  };
  if (error && !input) return <Alert showIcon type="error" message={error} action={<Button onClick={() => { setInput(undefined); setRetryVersion((value) => value + 1); }}>重试</Button>} />;
  if (!input) return <Spin tip="正在读取记录样本"><div style={{ height: 150 }} /></Spin>;

  return (
    <Space className={compact ? ui.compactRecordEditor : undefined} direction="vertical" size={compact ? 'small' : 'middle'} style={{ width: '100%' }}>
      {navigation}
      {instructions?.trim() && <Alert showIcon type="info" message="标注说明" description={instructions} />}
      {error && <Alert showIcon type="error" message={error} />}
      <Card size={compact ? 'small' : undefined} title={compact ? undefined : input.displayName || input.sourcePath || '记录样本'} extra={compact ? undefined : <Tag>{mode === 'entity' ? '实体抽取' : '关系标注'}</Tag>}>
        <Space direction="vertical" size={compact ? 'small' : 'middle'} style={{ width: '100%' }}>
          {fields.map((field) => {
            const fieldEntities = value.entities.filter((entity) => entity.path === field.path);
            return (
              <Card key={field.path} size="small" title={<Typography.Text code>{field.path}</Typography.Text>}>
                {typeof field.value === 'string' ? (
                  <>
                    <Input.TextArea
                      ref={(element) => { textareas.current[field.path] = element?.resizableTextArea?.textArea || null; }}
                      aria-label={`字段内容 ${field.path}`}
                      value={field.value}
                      readOnly
                      autoSize={{ minRows: compact ? 1 : 2, maxRows: compact ? 5 : 8 }}
                      onSelect={(event) => {
                        const target = event.currentTarget;
                        setSelection({ path: field.path, start: target.selectionStart, end: target.selectionEnd });
                      }}
                    />
                    {!readOnly && entityLabels.length > 0 && (
                      <Space wrap style={{ marginTop: 8 }}>
                        <Select aria-label="实体类型" value={entityLabels.some((label) => label.id === entityLabelIds[field.path]) ? entityLabelIds[field.path] : entityLabels[0]?.id} onChange={(id) => setEntityLabelIds((current) => ({ ...current, [field.path]: id }))} style={{ minWidth: 160 }} options={entityLabels.map((label) => ({ value: label.id, label: label.name }))} />
                        <Button disabled={selection?.path !== field.path || !selection || selection.start >= selection.end} onMouseDown={(event) => event.preventDefault()} onClick={() => addEntity(field)}>标记所选实体</Button>
                        {selection?.path === field.path && selection.start < selection.end && <Typography.Text type="secondary">已选中：{typeof field.value === 'string' ? field.value.slice(selection.start, selection.end) : ''}</Typography.Text>}
                      </Space>
                    )}
                    {!!fieldEntities.length && <Space wrap style={{ marginTop: 8 }}>{fieldEntities.map((entity) => {
                      const label = entityLabels.find((item) => item.id === entity.labelId)?.name || entity.labelId;
                      const text = typeof field.value === 'string' ? field.value.slice(entity.start, entity.end) : '';
                      return <Tag key={entity.id} closable={!readOnly} onClose={() => update({ ...value, entities: value.entities.filter((item) => item.id !== entity.id), relations: value.relations.filter((relation) => relation.from !== entity.id && relation.to !== entity.id) })}>{label}：{text}</Tag>;
                    })}</Space>}
                  </>
                ) : <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(field.value, null, 2)}</pre>}
              </Card>
            );
          })}
        </Space>
      </Card>
      {mode === 'relation' && (
        <Card title="关系标注">
          {!readOnly && <Space wrap>
            <Select aria-label="关系起点" placeholder="选择起点字段或实体" value={from || undefined} onChange={setFrom} style={{ minWidth: 260 }} options={[
              ...selectableFields.map((field) => ({ value: endpointValue('field', field.path), label: `字段：${field.path}` })),
              ...value.entities.map((entity) => ({ value: endpointValue('entity', entity.id), label: endpointLabel(endpointValue('entity', entity.id), value.entities, fields, entityLabels) })),
            ]} />
            <Select aria-label="关系类型" placeholder="关系类型" value={relationLabelId || undefined} onChange={setRelationLabelId} style={{ minWidth: 160 }} options={relationLabels.map((label) => ({ value: label.id, label: label.name }))} />
            <Select aria-label="关系终点" placeholder="选择终点字段或实体" value={to || undefined} onChange={setTo} style={{ minWidth: 260 }} options={[
              ...selectableFields.map((field) => ({ value: endpointValue('field', field.path), label: `字段：${field.path}` })),
              ...value.entities.map((entity) => ({ value: endpointValue('entity', entity.id), label: endpointLabel(endpointValue('entity', entity.id), value.entities, fields, entityLabels) })),
            ]} />
            <Button onClick={addRelation}>添加关系</Button>
          </Space>}
          <Space direction="vertical" style={{ width: '100%', marginTop: 12 }}>
            {value.relations.map((relation, index) => <Card size="small" key={`${relation.from}-${relation.to}-${index}`}>
              <Space>
                <Tag>{endpointLabel(value.entities.some((entity) => entity.id === relation.from) ? `entity:${relation.from}` : `field:${relation.from}`, value.entities, fields, entityLabels)}</Tag>
                <Typography.Text strong>{relationLabels.find((label) => label.id === relation.labelId)?.name || relation.labelId}</Typography.Text>
                <Tag>{endpointLabel(value.entities.some((entity) => entity.id === relation.to) ? `entity:${relation.to}` : `field:${relation.to}`, value.entities, fields, entityLabels)}</Tag>
                {!readOnly && <Button danger type="link" onClick={() => update({ ...value, relations: value.relations.filter((_, itemIndex) => itemIndex !== index) })}>删除</Button>}
              </Space>
            </Card>)}
            {!value.relations.length && <Typography.Text type="secondary">尚未添加关系</Typography.Text>}
          </Space>
        </Card>
      )}
      {!readOnly && <Input.TextArea aria-label="标注备注" placeholder="备注（可选）" value={value.notes || ''} rows={2} onChange={(event) => update({ ...value, notes: event.target.value })} />}
      {!readOnly && onSave && <Space wrap>
        <Button disabled={saving} loading={saving} onClick={() => void save(false)}>保存草稿</Button>
        <Button type="primary" disabled={saving || (!allowEmpty && mode === 'entity' && !value.entities.length) || (!allowEmpty && mode === 'relation' && !value.relations.length)} loading={saving} onClick={() => void save(true)}>标记完成并保存</Button>
      </Space>}
      {footerActions}
    </Space>
  );
}
