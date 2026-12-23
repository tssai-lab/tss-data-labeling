import { annotationId } from '@/services/annotationId.mjs';
import { useSaveNotification } from './useSaveNotification';
import ui from './workspaceUi.less';
import { Alert, Button, Card, Input, Modal, Select, Space, Spin, Tag, Typography } from 'antd';
import type { ReactNode } from 'react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { describeLabelingError, labelingJson } from '@/services/labeling';
import type { AssistantEditor } from './AnnotationAssistant';
import InstructionNote from './InstructionNote';
import { ColumnResizeHandle, textColumnWidth, useColumnWidths } from './ColumnResize';

type Label = { id: string; name: string };
type Entity = { id: string; path: string; start: number; end: number; labelId: string };
type Relation = { from: string; to: string; labelId: string };
export type RecordResult = { schemaVersion: string; entities: Entity[]; relations: Relation[]; notes?: string };
type Field = { path: string; value: unknown };
type RelationIssue = { message: string; fields: ('from' | 'type' | 'to')[] };

function escapePointer(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

function fieldsOf(value: unknown, path = ''): Field[] {
  if (Array.isArray(value)) {
    if (!value.length) return [{ path: path || '/', value }];
    return value.flatMap((item, index) => fieldsOf(item, `${path}/${index}`));
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) return [{ path: path || '/', value }];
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

function relationIssue(from: string, to: string, labelId: string, endpoints: ReadonlySet<string>, labels: readonly Label[]): RelationIssue | undefined {
  if (!from && !to) return { message: '请先选择关系起点和终点', fields: ['from', 'to'] };
  if (!from) return { message: '请先选择关系起点', fields: ['from'] };
  if (!to) return { message: '请先选择关系终点', fields: ['to'] };
  if (from === to) return { message: '关系起点和终点不能相同，请重新选择', fields: ['from', 'to'] };
  if (!endpoints.has(from)) return { message: '所选关系起点已失效，请重新选择', fields: ['from'] };
  if (!endpoints.has(to)) return { message: '所选关系终点已失效，请重新选择', fields: ['to'] };
  if (!labels.some((label) => label.id === labelId)) return { message: '请先选择有效的关系类型', fields: ['type'] };
  return undefined;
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
  instructionsDisplay,
  readOnly = false,
  allowEmpty = false,
  navigation,
  tableFooter,
  footerActions,
  renderAssistant,
  onSave,
  onGuard,
  compact = false,
  confirmRevision = false,
}: {
  path: string;
  compact?: boolean;
  confirmRevision?: boolean;
  mode: 'entity' | 'relation';
  result?: Partial<RecordResult>;
  resultSchemaId: string;
  entityLabels?: readonly Label[];
  relationLabels?: readonly Label[];
  instructions?: string;
  instructionsDisplay?: 'expanded' | 'collapsed' | 'plain';
  readOnly?: boolean;
  allowEmpty?: boolean;
  navigation?: ReactNode;
  tableFooter?: ReactNode;
  footerActions?: ReactNode;
  renderAssistant?: (content: ReactNode, editor: AssistantEditor) => ReactNode;
  onSave?: (result: RecordResult, done: boolean) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
}) {
  const { columnWidth, resizeColumn } = useColumnWidths();
  const [input, setInput] = useState<any>();
  const [retryVersion, setRetryVersion] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const saveNotification = useSaveNotification();
  const editState = useRef({ dirty: false, saving: false, version: 0 });
  const [selection, setSelection] = useState<{ path: string; start: number; end: number }>();
  const [entityLabelId, setEntityLabelId] = useState('');
  const [activeFieldPath, setActiveFieldPath] = useState('');
  const [entityLocation, setEntityLocation] = useState<{ inputPath: string; entity: Entity }>();
  const [relationLabelId, setRelationLabelId] = useState(relationLabels[0]?.id || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [relationAttempted, setRelationAttempted] = useState(false);
  const relationWarningId = useId();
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
  const activeField = readOnly ? undefined : fields.find((field) => field.path === activeFieldPath) || defaultField || fields[0];
  const displayFieldName = (fieldPath: string): string => mode === 'relation' ? fieldPath : fieldName(fieldPath);
  const relationEndpoints = new Set([
    ...selectableFields.map((field) => endpointValue('field', field.path)),
    ...value.entities.map((entity) => endpointValue('entity', entity.id)),
  ]);
  const relationError = relationIssue(from, to, relationLabelId, relationEndpoints, relationLabels);
  const relationWarning = relationAttempted ? relationError : undefined;

  useEffect(() => {
    setEntityLabelId(''); setActiveFieldPath(''); setSelection(undefined);
    setEntityLocation(undefined);
    setFrom(''); setTo(''); setRelationLabelId(relationLabels[0]?.id || '');
    setRelationAttempted(false);
  }, [path, resultSchemaId]);

  useEffect(() => {
    if (entityLocation?.inputPath !== path) return;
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
    editState.current.dirty = false;
  }, [path, result, resultSchemaId]);

  useEffect(() => {
    onGuard?.(() => !editState.current.saving &&
      (!editState.current.dirty || window.confirm('当前标注尚未保存，确认离开？')));
    return () => onGuard?.(() => true);
  }, [onGuard]);

  const update = (next: RecordResult) => {
    editState.current.version += 1;
    editState.current.dirty = true;
    setValue(next);
  };

  const prepareSuggestion: AssistantEditor['prepareSuggestion'] = (result) => {
    if (result.schemaVersion !== resultSchemaId || !Array.isArray(result.entities) ||
        !Array.isArray(result.relations) || (mode === 'entity' && result.relations.length)) {
      throw new Error('建议与当前记录标注格式不符');
    }
    const entities = result.entities as Entity[];
    const relations = result.relations as Relation[];
    const entityTypes = new Set(entityLabels.map(({ id }) => id));
    const relationTypes = new Set(relationLabels.map(({ id }) => id));
    const values = new Map(fields.map((field) => [field.path, field.value]));
    const ids = new Set<string>();
    for (const entity of entities) {
      const text = entity && values.get(entity.path);
      if (!entity || typeof entity.id !== 'string' || !entity.id.trim() || ids.has(entity.id) ||
          typeof text !== 'string' || !Number.isSafeInteger(entity.start) || !Number.isSafeInteger(entity.end) ||
          entity.start < 0 || entity.start >= entity.end || entity.end > text.length ||
          !entityTypes.has(entity.labelId)) {
        throw new Error('建议包含无效的实体位置或类型');
      }
      ids.add(entity.id);
    }
    const endpointExists = (id: string) => ids.has(id) || values.has(id);
    for (const relation of relations) {
      if (!relation || relation.from === relation.to || !endpointExists(relation.from) ||
          !endpointExists(relation.to) || !relationTypes.has(relation.labelId)) {
        throw new Error('建议包含无效的关系端点或类型');
      }
    }
    if (!entities.length && !relations.length) return null;
    return {
      description: mode === 'entity' ? entities.length + ' 个实体'
        : entities.length + ' 个实体、' + relations.length + ' 条关系',
      apply: () => {
        update({ ...value, entities, relations });
        setSelection(undefined);
        setFrom('');
        setTo('');
        setRelationAttempted(false);
        setError('');
      },
    };
  };
  const save = async (done: boolean) => {
    if (!onSave || readOnly || editState.current.saving) return;
    if (done && !allowEmpty && mode === 'entity' && value.entities.length === 0) {
      setError('至少标注一个实体后才能完成');
      return;
    }
    if (done && !allowEmpty && mode === 'relation' && value.relations.length === 0) {
      setError('至少标注一个关系后才能完成');
      return;
    }
    editState.current.version += 1;
    editState.current.saving = true;
    setSaving(true);
    setError('');
    try {
      const saved = { ...value, schemaVersion: resultSchemaId };
      await onSave(saved, done);
      setValue(saved);
      editState.current.dirty = false;
      saveNotification.saved(done);
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      editState.current.saving = false;
      setSaving(false);
    }
  };
  const addEntity = (field: Field) => {
    if (readOnly || saving) return;
    const textarea = textareas.current[field.path];
    const text = field.value;
    const labelId = entityLabelId;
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
    if (readOnly || saving) return;
    setRelationAttempted(true);
    if (relationError) return;
    const resolve = (endpoint: string) => endpoint.startsWith('entity:') ? endpoint.slice(7) : endpoint.slice(6);
    setError('');
    update({ ...value, relations: [...value.relations, { from: resolve(from), to: resolve(to), labelId: relationLabelId }] });
    setFrom('');
    setTo('');
    setRelationAttempted(false);
  };
  const selectField = (field: Field): void => {
    if (readOnly) {
      Modal.info({ title: displayFieldName(field.path), width: 680,
        content: <Typography.Paragraph style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '60vh', overflowY: 'auto' }}>{fieldText(field.value)}</Typography.Paragraph>,
      });
      return;
    }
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
    setFrom((current) => current === endpointValue('entity', id) ? '' : current);
    setTo((current) => current === endpointValue('entity', id) ? '' : current);
  };
  if (error && !input) return <Alert showIcon type="error" message={error} action={<Button onClick={() => { setInput(undefined); setRetryVersion((value) => value + 1); }}>重试</Button>} />;
  if (!input) return <Spin tip="正在读取记录样本"><div style={{ height: 150 }} /></Spin>;

  const fieldColumns = fields.map((field) => ({
    key: `field:${field.path}`, label: displayFieldName(field.path),
    width: columnWidth(`field:${field.path}`, textColumnWidth([displayFieldName(field.path), fieldText(field.value)], 104, 320)),
  }));
  const entityColumns = [
    { key: 'entity:field', label: '字段', values: value.entities.map((entity) => displayFieldName(entity.path)) },
    { key: 'entity:text', label: '实体文字', values: value.entities.map((entity) => {
      const field = fields.find((item) => item.path === entity.path);
      return typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : '';
    }) },
    { key: 'entity:type', label: '实体类型', values: value.entities.map((entity) => entityLabels.find((label) => label.id === entity.labelId)?.name || entity.labelId) },
    ...(!readOnly ? [{ key: 'entity:action', label: '操作', values: ['删除'] }] : []),
  ].map((column) => ({ ...column, width: columnWidth(column.key, textColumnWidth([column.label, ...column.values])) }));
  const documentColumns = [
    { key: 'document:path', label: '字段路径', values: fields.map((field) => field.path) },
    { key: 'document:value', label: '内容预览', values: fields.map((field) => fieldText(field.value)) },
    { key: 'document:count', label: '实体数', values: [] },
  ].map((column) => ({ ...column, width: columnWidth(column.key, textColumnWidth([column.label, ...column.values])) }));
  const columnHeading = (column: { key: string; label: string; width: number }) => <>
    {column.label}<ColumnResizeHandle label={column.label} width={column.width} onResize={(width) => resizeColumn(column.key, width)} />
  </>;

  const content = (
    <Space className={`${ui.recordEditor} ${compact ? ui.compactRecordEditor : ''}`} direction="vertical" size={compact ? 'small' : 'middle'} style={{ width: '100%' }}>
      {navigation}
      <InstructionNote text={instructions} display={instructionsDisplay || (compact ? 'collapsed' : 'expanded')} />
      {error && <Alert showIcon type="error" message={error} />}
      <Card size={compact ? 'small' : undefined} title={compact ? undefined : input.displayName || input.sourcePath || '记录样本'} extra={compact ? undefined : <Tag>{mode === 'entity' ? '实体抽取' : '关系标注'}</Tag>}>
          <div className={ui.structuredEntityEditor}>
            <div className={ui.recordSectionHeading}>
              <Typography.Text strong>{mode === 'entity' ? '当前行数据' : '文档字段'}</Typography.Text>
            </div>
            {mode === 'entity' ? <div className={ui.recordTableScroll} tabIndex={0} role="region" aria-label="当前行字段表格">
              <table className={ui.recordFieldTable} style={{ width: fieldColumns.reduce((sum, column) => sum + column.width, 0) }}>
                <colgroup>{fieldColumns.map((column) => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
                <thead><tr>{fieldColumns.map((column, index) => <th key={column.key} scope="col" className={!readOnly && activeField?.path === fields[index].path ? ui.recordActiveColumn : undefined}>{columnHeading(column)}</th>)}</tr></thead>
                <tbody><tr>{fields.map((field) => <td key={field.path} className={!readOnly && activeField?.path === field.path ? ui.recordActiveColumn : undefined}>
                  <button type="button" className={ui.recordFieldCell} aria-label={`查看字段 ${fieldName(field.path)}`} aria-pressed={activeField?.path === field.path} onClick={() => selectField(field)}>
                    <span>{fieldText(field.value) || '（空字符串）'}</span>
                    {!!value.entities.filter((entity) => entity.path === field.path).length && <small>{value.entities.filter((entity) => entity.path === field.path).length} 个实体</small>}
                  </button>
                </td>)}</tr></tbody>
              </table>
            </div> : <div className={`${ui.recordTableScroll} ${ui.documentFieldScroll}`} tabIndex={0} role="region" aria-label="文档字段列表">
              <table className={ui.documentFieldTable} style={{ width: documentColumns.reduce((sum, column) => sum + column.width, 0) }}>
                <colgroup>{documentColumns.map((column) => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
                <thead><tr>{documentColumns.map((column) => <th key={column.key} scope="col">{columnHeading(column)}</th>)}</tr></thead>
                <tbody>{fields.map((field) => <tr key={field.path} className={activeField?.path === field.path ? ui.documentActiveRow : undefined}>
                  <td><button type="button" className={ui.recordFieldLink} aria-label={`查看字段 ${field.path}`} aria-pressed={activeField?.path === field.path} onClick={() => selectField(field)}>{field.path}</button></td>
                  <td><button type="button" className={ui.documentFieldValue} title={fieldText(field.value)} aria-label={`查看字段内容 ${field.path}`} onClick={() => selectField(field)}>{fieldText(field.value) || '（空字符串）'}</button></td>
                  <td>{value.entities.filter((entity) => entity.path === field.path).length}</td>
                </tr>)}</tbody>
              </table>
            </div>}
            {!readOnly && activeField && <section ref={fieldDetail} className={ui.recordFieldDetail} aria-label="当前字段标注">
              <div className={ui.recordSectionHeading}>
                <Typography.Text strong>{displayFieldName(activeField.path)}</Typography.Text>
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
                    if (!readOnly && target.selectionStart < target.selectionEnd) editState.current.version += 1;
                    setSelection({ path: activeField.path, start: target.selectionStart, end: target.selectionEnd });
                  }}
                />
                {!readOnly && <div className={ui.recordEntityToolbar}>
                  <Select aria-label="实体类型" placeholder="选择实体类型" value={entityLabels.some((label) => label.id === entityLabelId) ? entityLabelId : undefined}
                    disabled={saving || !entityLabels.length} onChange={(label) => { editState.current.version += 1; setEntityLabelId(label); }}
                    options={entityLabels.map((label) => ({ value: label.id, label: label.name }))} />
                  <Button type="primary" disabled={saving || !entityLabels.some((label) => label.id === entityLabelId) || selection?.path !== activeField.path || !selection || selection.start >= selection.end}
                    onMouseDown={(event) => event.preventDefault()} onClick={() => addEntity(activeField)}>标记所选实体</Button>
                  <Typography.Text type="secondary">{selection?.path === activeField.path && selection.start < selection.end
                    ? `已选中：${activeField.value.slice(selection.start, selection.end)}` : '尚未选择文字'}</Typography.Text>
                </div>}
              </> : <pre className={ui.recordNonTextValue}>{fieldText(activeField.value)}</pre>}
              {typeof activeField.value !== 'string' && <Typography.Text type="secondary">此字段为非文本值，仅供查看；请选择文本字段标注实体。</Typography.Text>}
            </section>}
            <section aria-label="已标注实体">
              <div className={ui.recordSectionHeading}><Typography.Text strong>已标注实体 · {value.entities.length}</Typography.Text></div>
              {value.entities.length > 0 ? <div className={ui.recordTableScroll} tabIndex={0} role="region" aria-label="已标注实体列表">
                <table className={ui.recordEntityTable} style={{ width: entityColumns.reduce((sum, column) => sum + column.width, 0) }}>
                  <colgroup>{entityColumns.map((column) => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
                  <thead><tr>{entityColumns.map((column) => <th key={column.key} scope="col">{columnHeading(column)}</th>)}</tr></thead>
                  <tbody>{value.entities.map((entity) => {
                    const field = fields.find((item) => item.path === entity.path);
                    return <tr key={entity.id}>
                      <td><button type="button" className={ui.recordFieldLink} disabled={!field} title="定位到原文"
                        aria-label={`定位实体 ${typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : entity.id}，字段 ${displayFieldName(entity.path)}`}
                        onClick={() => locateEntity(entity)}>{displayFieldName(entity.path)}</button></td>
                      <td>{typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : '原始字段不可用'}</td>
                      <td><Tag>{entityLabels.find((label) => label.id === entity.labelId)?.name || entity.labelId}</Tag></td>
                      {!readOnly && <td><Button type="link" danger disabled={saving} aria-label={`删除实体 ${typeof field?.value === 'string' ? field.value.slice(entity.start, entity.end) : entity.id}`} onClick={() => removeEntity(entity.id)}>删除</Button></td>}
                    </tr>;
                  })}</tbody>
                </table>
              </div> : <div className={ui.recordEntityEmpty}>{readOnly ? '本次结果未标记实体' : '尚未标记实体，请在上方字段内容中选中文字。'}</div>}
            </section>
            {tableFooter && <div className={ui.recordTableFooter}>{tableFooter}</div>}
          </div>
      </Card>
      {mode === 'relation' && (
        <Card title="关系标注">
          {!readOnly && <div className={ui.recordRelationToolbar}>
            <Select aria-label="关系起点" placeholder="选择起点字段或实体" value={from || undefined} onChange={(endpoint) => { editState.current.version += 1; setFrom(endpoint); }}
              status={relationWarning?.fields.includes('from') ? 'warning' : undefined}
              aria-invalid={relationWarning?.fields.includes('from') || undefined} aria-describedby={relationWarning?.fields.includes('from') ? relationWarningId : undefined} options={[
              ...selectableFields.map((field) => ({ value: endpointValue('field', field.path), label: `字段：${field.path}` })),
              ...value.entities.map((entity) => ({ value: endpointValue('entity', entity.id), label: `${endpointLabel(endpointValue('entity', entity.id), value.entities, fields, entityLabels)} · ${entity.path}` })),
            ]} />
            <Select aria-label="关系类型" placeholder="关系类型" value={relationLabelId || undefined} onChange={(label) => { editState.current.version += 1; setRelationLabelId(label); }}
              status={relationWarning?.fields.includes('type') ? 'warning' : undefined}
              aria-invalid={relationWarning?.fields.includes('type') || undefined} aria-describedby={relationWarning?.fields.includes('type') ? relationWarningId : undefined}
              options={relationLabels.map((label) => ({ value: label.id, label: label.name }))} />
            <Select aria-label="关系终点" placeholder="选择终点字段或实体" value={to || undefined} onChange={(endpoint) => { editState.current.version += 1; setTo(endpoint); }}
              status={relationWarning?.fields.includes('to') ? 'warning' : undefined}
              aria-invalid={relationWarning?.fields.includes('to') || undefined} aria-describedby={relationWarning?.fields.includes('to') ? relationWarningId : undefined} options={[
              ...selectableFields.map((field) => ({ value: endpointValue('field', field.path), label: `字段：${field.path}` })),
              ...value.entities.map((entity) => ({ value: endpointValue('entity', entity.id), label: `${endpointLabel(endpointValue('entity', entity.id), value.entities, fields, entityLabels)} · ${entity.path}` })),
            ]} />
            <Button disabled={saving} onClick={addRelation}>添加关系</Button>
          </div>}
          {!readOnly && relationWarning && <Alert id={relationWarningId} role="alert" type="warning" showIcon
            message={relationWarning.message} style={{ marginTop: 12 }} />}
          <Space className={ui.recordRelationList} direction="vertical" style={{ width: '100%', marginTop: 12 }}>
            {value.relations.map((relation, index) => <Card size="small" key={`${relation.from}-${relation.to}-${index}`}>
              <Space wrap>
                <Tag>{endpointLabel(value.entities.some((entity) => entity.id === relation.from) ? `entity:${relation.from}` : `field:${relation.from}`, value.entities, fields, entityLabels)}</Tag>
                <span aria-hidden="true">→</span>
                <Typography.Text strong>{relationLabels.find((label) => label.id === relation.labelId)?.name || relation.labelId}</Typography.Text>
                <span aria-hidden="true">→</span>
                <Tag>{endpointLabel(value.entities.some((entity) => entity.id === relation.to) ? `entity:${relation.to}` : `field:${relation.to}`, value.entities, fields, entityLabels)}</Tag>
                {!readOnly && <Button danger type="link" disabled={saving} aria-label={`删除关系 ${index + 1}`} onClick={() => update({ ...value, relations: value.relations.filter((_, itemIndex) => itemIndex !== index) })}>删除</Button>}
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
        {!confirmRevision && <Button disabled={saving} loading={saving} onClick={() => void save(false)}>保存草稿</Button>}
        <Button type="primary" disabled={saving || (!allowEmpty && mode === 'entity' && !value.entities.length) || (!allowEmpty && mode === 'relation' && !value.relations.length)} loading={saving} onClick={() => void save(true)}>{confirmRevision ? '修改并确认' : '标记完成并保存'}</Button>
        {footerActions}
      </Space>}
      {(readOnly || !onSave) && footerActions}
    </Space>
  );
  if (!renderAssistant) return content;
  const disabled = readOnly || !input || saving;
  return renderAssistant(content, {
    disabled,
    readEditor: () => ({
      blocked: disabled || editState.current.saving,
      editVersion: editState.current.version,
      hasWork: editState.current.dirty || Boolean(value.entities.length || value.relations.length || value.notes),
    }),
    prepareSuggestion,
  });
}
