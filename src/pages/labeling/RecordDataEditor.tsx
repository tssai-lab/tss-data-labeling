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

function orderedRecordFields(record: unknown, columns: unknown): Field[] {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return fieldsOf(record);
  const values = record as Record<string, unknown>;
  const sourceColumns = Array.isArray(columns) ? columns.filter((column): column is string => typeof column === 'string') : [];
  const keys = [...new Set([...sourceColumns, ...Object.keys(values)])];
  return keys.filter((key) => Object.hasOwn(values, key))
    .flatMap((key) => fieldsOf(values[key], `/${escapePointer(key)}`));
}

function fieldName(path: string): string {
  return path.slice(1).split('/').map((part) => part.replace(/~1/g, '/').replace(/~0/g, '~')).join(' / ');
}

function fieldText(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value) ?? '';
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
  const [entityLabelId, setEntityLabelId] = useState('');
  const [activeFieldPath, setActiveFieldPath] = useState('');
  const [entityLocation, setEntityLocation] = useState<{ inputPath: string; entity: Entity }>();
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
  const fieldDetail = useRef<HTMLElement | null>(null);
  const fields = useMemo(() => mode === 'entity'
    ? orderedRecordFields(input?.record, input?.columns) : fieldsOf(input?.record), [mode, input?.record, input?.columns]);
  const selectableFields = fields.filter((field) => typeof field.value === 'string');
  const defaultField = selectableFields.reduce<Field | undefined>((longest, field) =>
    !longest || (field.value as string).length > (longest.value as string).length ? field : longest, undefined);
  const activeField = fields.find((field) => field.path === activeFieldPath) || defaultField || fields[0];

  useEffect(() => {
    setEntityLabelIds({}); setEntityLabelId(''); setActiveFieldPath(''); setSelection(undefined);
    setEntityLocation(undefined);
  }, [path, resultSchemaId]);

  useEffect(() => {
    if (mode !== 'entity' || entityLocation?.inputPath !== path) return;
    const detail = fieldDetail.current;
    if (!detail || !entityLocation) return;
    // 等字段内容更新到页面后，再定位原文；重复点击同一实体也会执行。
    detail.scrollIntoView({ block: 'center', behavior: 'instant' });
    const textarea = detail.querySelector('textarea');
    if (textarea) {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(entityLocation.entity.start, entityLocation.entity.end);
    }
  }, [entityLocation, mode, path]);

  useEffect(() => {
    const abort = new AbortController();
    setInput(undefined);
    setError('');
    void labelingJson<any>(path, { signal: abort.signal })
      .then((response) => {
        if (abort.signal.aborted) return;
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
    const labelId = mode === 'entity' ? entityLabelId : entityLabelIds[field.path] || entityLabels[0]?.id;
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
  const selectField = (field: Field): void => {
    setActiveFieldPath(field.path);
    setSelection(undefined);
  };
  const locateEntity = (entity: Entity): void => {
    const field = fields.find((item) => item.path === entity.path);
    if (!field) return;
    selectField(field);
    setEntityLocation({ inputPath: path, entity });
  };
  const removeEntity = (id: string): void => {
    if (readOnly || saving) return;
    update({ ...value, entities: value.entities.filter((entity) => entity.id !== id),
      relations: value.relations.filter((relation) => relation.from !== id && relation.to !== id) });
  };
  if (error && !input) return <Alert showIcon type="error" message={error} action={<Button onClick={() => { setInput(undefined); setRetryVersion((value) => value + 1); }}>重试</Button>} />;
  if (!input) return <Spin tip="正在读取记录样本"><div style={{ height: 150 }} /></Spin>;

  return (
    <Space className={`${ui.recordEditor} ${compact ? ui.compactRecordEditor : ''}`} direction="vertical" size={compact ? 'small' : 'middle'} style={{ width: '100%' }}>
      {navigation}
      {instructions?.trim() && <Alert showIcon type="info" message="标注说明" description={instructions} />}
      {error && <Alert showIcon type="error" message={error} />}
      <Card size={compact ? 'small' : undefined} title={compact ? undefined : input.displayName || input.sourcePath || '记录样本'} extra={compact ? undefined : <Tag>{mode === 'entity' ? '实体抽取' : '关系标注'}</Tag>}>
        {mode === 'entity' ? (
          <div className={ui.structuredEntityEditor}>
            <div className={ui.recordSectionHeading}>
              <Typography.Text strong>当前行数据</Typography.Text>
              <Typography.Text type="secondary">{input.sourceRow != null ? `来源第 ${input.sourceRow} 行 · ` : ''}点击字段查看完整内容</Typography.Text>
            </div>
            <div className={ui.recordTableScroll} tabIndex={0} role="region" aria-label="当前行字段表格">
              <table className={ui.recordFieldTable}>
                <thead><tr>{fields.map((field) => <th key={field.path} scope="col" className={activeField?.path === field.path ? ui.recordActiveColumn : undefined}>{fieldName(field.path)}</th>)}</tr></thead>
                <tbody><tr>{fields.map((field) => <td key={field.path} className={activeField?.path === field.path ? ui.recordActiveColumn : undefined}>
                  <button type="button" className={ui.recordFieldCell} aria-label={`查看字段 ${fieldName(field.path)}`} aria-pressed={activeField?.path === field.path} onClick={() => selectField(field)}>
                    <span>{fieldText(field.value) || '（空字符串）'}</span>
                    {!!value.entities.filter((entity) => entity.path === field.path).length && <small>{value.entities.filter((entity) => entity.path === field.path).length} 个实体</small>}
                  </button>
                </td>)}</tr></tbody>
              </table>
            </div>
            {activeField && <section ref={fieldDetail} className={ui.recordFieldDetail} aria-label="当前字段标注">
              <div className={ui.recordSectionHeading}>
                <Typography.Text strong>{fieldName(activeField.path)}</Typography.Text>
                <Typography.Text type="secondary">{readOnly ? '原始字段内容 · 只读参考' : '选中文字，再选择实体类型并标记'}</Typography.Text>
              </div>
              {typeof activeField.value === 'string' ? <>
                <Input.TextArea
                  ref={(element) => { textareas.current[activeField.path] = element?.resizableTextArea?.textArea || null; }}
                  aria-label={`字段内容 ${activeField.path}`}
                  value={activeField.value}
                  readOnly
                  autoSize={{ minRows: compact ? 2 : 3, maxRows: compact ? 5 : 8 }}
                  onSelect={(event) => {
                    const target = event.currentTarget;
                    setSelection({ path: activeField.path, start: target.selectionStart, end: target.selectionEnd });
                  }}
                />
                {!readOnly && <div className={ui.recordEntityToolbar}>
                  <Select aria-label="实体类型" placeholder="选择实体类型" value={entityLabels.some((label) => label.id === entityLabelId) ? entityLabelId : undefined}
                    disabled={saving || !entityLabels.length} onChange={setEntityLabelId}
                    options={entityLabels.map((label) => ({ value: label.id, label: label.name }))} />
                  <Button type="primary" disabled={saving || !entityLabels.some((label) => label.id === entityLabelId) || selection?.path !== activeField.path || !selection || selection.start >= selection.end}
                    onMouseDown={(event) => event.preventDefault()} onClick={() => addEntity(activeField)}>标记所选实体</Button>
                  <Typography.Text type="secondary">{selection?.path === activeField.path && selection.start < selection.end
                    ? `已选中：${activeField.value.slice(selection.start, selection.end)}` : '尚未选择文字'}</Typography.Text>
                </div>}
              </> : <pre className={ui.recordNonTextValue}>{fieldText(activeField.value)}</pre>}
              {typeof activeField.value !== 'string' && <Typography.Text type="secondary">此字段为非文本值，仅供查看；请选择文本字段标注实体。</Typography.Text>}
            </section>}
            <section aria-label="已标记实体">
              <div className={ui.recordSectionHeading}><Typography.Text strong>已标记实体 · {value.entities.length}</Typography.Text></div>
              {value.entities.length > 0 ? <div className={ui.recordTableScroll} tabIndex={0} role="region" aria-label="已标记实体列表">
                <table className={ui.recordEntityTable}>
                  <thead><tr><th scope="col">字段</th><th scope="col">实体文字</th><th scope="col">实体类型</th>{!readOnly && <th scope="col">操作</th>}</tr></thead>
                  <tbody>{value.entities.map((entity) => {
                    const field = fields.find((item) => item.path === entity.path);
                    return <tr key={entity.id}>
                      <td><button type="button" className={ui.recordFieldLink} disabled={!field} title="定位到原文"
                        aria-label={`定位实体 ${typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : entity.id}，字段 ${fieldName(entity.path)}`}
                        onClick={() => locateEntity(entity)}>{fieldName(entity.path)}</button></td>
                      <td>{typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : '原始字段不可用'}</td>
                      <td><Tag>{entityLabels.find((label) => label.id === entity.labelId)?.name || entity.labelId}</Tag></td>
                      {!readOnly && <td><Button type="link" danger disabled={saving} aria-label={`删除实体 ${typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : entity.id}`} onClick={() => removeEntity(entity.id)}>删除</Button></td>}
                    </tr>;
                  })}</tbody>
                </table>
              </div> : <div className={ui.recordEntityEmpty}>{readOnly ? '本次结果未标记实体' : '尚未标记实体，请在上方字段内容中选中文字。'}</div>}
            </section>
          </div>
        ) : <Space direction="vertical" size={compact ? 'small' : 'middle'} style={{ width: '100%' }}>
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
                      return <Tag key={entity.id} closable={!readOnly && !saving} onClose={() => removeEntity(entity.id)}>{label}：{text}</Tag>;
                    })}</Space>}
                  </>
                ) : <pre style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{JSON.stringify(field.value, null, 2)}</pre>}
              </Card>
            );
          })}
        </Space>}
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
      {readOnly ? <section aria-label="标注备注">
        <div className={ui.recordSectionHeading}><Typography.Text strong>标注备注</Typography.Text></div>
        <Typography.Paragraph style={{ margin: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}
          type={value.notes?.trim() ? undefined : 'secondary'}>{value.notes?.trim() ? value.notes : '未填写标注备注'}</Typography.Paragraph>
      </section> : <Input.TextArea aria-label="标注备注" placeholder="备注（可选）" value={value.notes || ''} rows={2} onChange={(event) => update({ ...value, notes: event.target.value })} />}
      {!readOnly && onSave && <Space wrap>
        <Button disabled={saving} loading={saving} onClick={() => void save(false)}>保存草稿</Button>
        <Button type="primary" disabled={saving || (!allowEmpty && mode === 'entity' && !value.entities.length) || (!allowEmpty && mode === 'relation' && !value.relations.length)} loading={saving} onClick={() => void save(true)}>标记完成并保存</Button>
      </Space>}
      {footerActions}
    </Space>
  );
}
