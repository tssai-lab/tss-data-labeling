import { Alert, Button, Space, Spin } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { describeLabelingError } from '@/services/labeling';
import { editorBinding } from '@/services/editorBinding';
import type { TaskBinding } from '@/services/labelingTemplates.mjs';
import ClassificationImageEditor from './ClassificationImageEditor';
import MultilabelImageEditor from './MultilabelImageEditor';
import { recordEditor } from './RecordEditorRegistry';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import type { NativeEditorResult, WindowResult, RecordResult, RangeResult } from '@/services/annotationResult';
import { AnnotationInstructions, type Label } from './recordEditing';

export type FrozenEditorSpec = TaskBinding & {
  labels?: readonly Label[];
  instructions?: string;
  editorConfig?: {
    entityLabels?: readonly Label[];
    completion?: { allowEmpty?: boolean };
  };
};
export type { NativeEditorResult } from '@/services/annotationResult';
export type FrozenResultEditorProps = {
  spec: FrozenEditorSpec;
  path: string;
  result?: unknown;
  imageUrl?: string;
  readOnly?: boolean;
  instructions?: string;
  navigation?: ReactNode;
  footerActions?: ReactNode;
  onSave?: (result: NativeEditorResult, done: boolean, inputHash?: string) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
  onSampleChange?: (sampleId: string) => void;
};

// The caller supplies the authorized sample path and frozen specification.
// Task type alone must never select an editor for historical or AI results.
export default function FrozenResultEditor(props: FrozenResultEditorProps) {
  const resolved = editorBinding(props.spec);
  if (resolved.error || !resolved.binding)
    return <Alert type="error" showIcon message={resolved.error || '无法解析冻结规范'} />;
  const binding = resolved.binding;
  const labels = props.spec.labels || [];
  const instructions = props.instructions ?? props.spec.instructions;
  const allowEmpty = !!props.spec.editorConfig?.completion?.allowEmpty;
  if (binding.editorKey === 'time-series-window-editor')
    return <TimeSeriesWindowEditor {...props} result={props.result as WindowResult | undefined}
      labels={labels} resultSchemaVersion={binding.version} instructions={instructions} allowEmpty={allowEmpty} />;
  const RecordEditor = recordEditor(binding.editorKey);
  if (RecordEditor) {
    const relation = binding.editorKey === 'semi-structured-relation-annotation-editor';
    return <RecordEditor {...props} result={props.result as RecordResult | RangeResult | undefined}
      mode={relation ? 'relation' : 'entity'} resultSchemaId={binding.resultSchemaId || ''}
      entityLabels={binding.editorKey === 'structured-range-annotation-editor' ? labels : props.spec.editorConfig?.entityLabels || labels}
      relationLabels={relation ? labels : []} instructions={instructions} allowEmpty={allowEmpty} />;
  }
  if (['image-classification-editor', 'image-multilabel-editor'].includes(binding.editorKey))
    return <ImageResultEditor {...props} multiple={binding.editorKey === 'image-multilabel-editor'}
      instructions={instructions} />;
  return <Alert type="warning" showIcon message="当前插件没有注册结果编辑器" description={binding.editorKey} />;
}

function ImageResultEditor({ spec, result, imageUrl, multiple, readOnly, onSave, onGuard, instructions, footerActions }: FrozenResultEditorProps & { multiple: boolean }) {
  const initial = result as { labelId?: string; labelIds?: string[] } | undefined;
  const validShape = multiple ? initial?.labelIds === undefined || (Array.isArray(initial.labelIds) && initial.labelIds.every(id => typeof id === 'string'))
    : initial?.labelId === undefined || typeof initial.labelId === 'string';
  const initialIds = !validShape ? [] : multiple ? initial?.labelIds || [] : initial?.labelId ? [initial.labelId] : [];
  const signature = JSON.stringify(initialIds);
  const [selected, setSelected] = useState<string[]>(initialIds);
  const [saving, setSaving] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const dirty = JSON.stringify([...selected].sort()) !== JSON.stringify([...initialIds].sort());
  const labels = spec.labels || [];
  const valid = (selected.length > 0 || !!spec.editorConfig?.completion?.allowEmpty)
    && selected.every(id => labels.some(label => label.id === id));
  useEffect(() => { setSelected(JSON.parse(signature)); setError(''); }, [signature]);
  useEffect(() => {
    onGuard?.(() => !lock.current && (!onSave || !dirty || window.confirm('当前修订尚未保存，是否放弃并离开？')));
    const warn = (event: BeforeUnloadEvent) => {
      if (onSave && (dirty || saving)) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warn);
    return () => { onGuard?.(() => true); window.removeEventListener('beforeunload', warn); };
  }, [dirty, saving, onSave, onGuard]);
  if (!imageUrl) return <Spin />;
  const originalValid = validShape && initialIds.every(id => labels.some(label => label.id === id));
  if (!originalValid) return <Alert type="error" message="当前分类不属于冻结规范，请核对历史结果" />;
  const change = (ids: string[]) => { if (!readOnly && !saving) setSelected(ids); };
  const save = async () => {
    if (!onSave || !valid || lock.current || readOnly) return;
    lock.current = true; setSaving(true); setError('');
    try {
      const value = multiple ? (selected.length ? { labelIds: [...selected].sort() } : {})
        : (selected[0] ? { labelId: selected[0] } : {});
      await onSave(value, true);
    } catch (reason) { setError(describeLabelingError(reason)); }
    finally { lock.current = false; setSaving(false); }
  };
  return <Space direction="vertical" style={{ width: '100%' }}>
    <AnnotationInstructions instructions={instructions} />
    {error && <Alert type="error" showIcon message={error} />}
    {multiple ? <MultilabelImageEditor imageUrl={imageUrl} labels={labels} value={selected} onChange={ids => change(ids)} disabled={readOnly || saving} />
      : <ClassificationImageEditor imageUrl={imageUrl} labels={labels} value={selected[0] || ''} onChange={id => change(id ? [id] : [])} disabled={readOnly || saving} />}
    <Space>{onSave && !readOnly && <Button type="primary" loading={saving} disabled={!valid || !dirty} onClick={() => void save()}>保存修订结果</Button>}{footerActions}</Space>
  </Space>;
}
