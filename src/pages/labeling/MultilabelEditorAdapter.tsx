import { Alert, Button, Space } from 'antd';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { describeLabelingError } from '@/services/labeling';
import type { ClassificationEditorHandle, ClassificationEditorProps, EditorState, SaveInput } from './ClassificationEditorAdapter';
import MultilabelImageEditor from './MultilabelImageEditor';
import styles from './annotationWorkspace.less';

export default forwardRef<ClassificationEditorHandle, ClassificationEditorProps>(function MultilabelEditorAdapter(props, ref) {
  const lock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const initial = props.draft.result.labelIds || [];
  const [selected, setSelected] = useState<string[]>(initial);
  const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((id, index) => id === b[index]);
  const ordered = (ids: string[]): string[] => [...new Set(ids)].sort();
  const dirty = !same(ordered(selected), ordered(initial));

  function getState(): EditorState {
    return {
      assignmentId: props.assignmentId,
      sampleId: props.sampleId,
      specVersionId: props.specVersionId,
      dirty,
      saving: lock.current || saving,
      valid: (selected.length > 0 || !!props.allowEmpty) && selected.every((id) => props.labels.some((label) => label.id === id)),
      explicitDone: dirty ? false : props.draft.explicitDone,
      revision: props.draft.revision,
    };
  }
  useImperativeHandle(ref, () => ({ getState }));
  useEffect(() => { props.onStateChange(getState()); }, [selected, saving, props.draft]);
  useEffect(() => { setSelected(props.draft.result.labelIds || []); setUncertain(false); }, [props.sampleId, props.draft.revision]);

  async function save(done: boolean): Promise<void> {
    if (props.readOnly || props.disabled || lock.current || uncertain) throw new Error('当前任务不能保存，请先核对草稿状态');
    if (done && !getState().valid) throw new Error('请先选择至少一个有效分类标签');
    const input: SaveInput = {
      baseRevision: props.draft.revision,
      explicitDone: done,
      resultFormat: 'image-multilabel-v1',
      result: selected.length ? { labelIds: ordered(selected) } : {},
    };
    lock.current = true;
    setSaving(true);
    try {
      const result = await props.onSave(input);
      if (result.assignmentId !== props.assignmentId || result.sampleId !== props.sampleId ||
          !Number.isSafeInteger(result.revision) || result.revision <= input.baseRevision ||
          result.resultFormat !== input.resultFormat ||
          !same(result.result.labelIds || [], input.result.labelIds || []) ||
          result.explicitDone !== input.explicitDone) throw new Error('草稿回执不匹配，请重新读取');
    } catch (error) {
      setUncertain(true);
      props.onError({ code: 'DRAFT_SAVE_UNCONFIRMED', message: describeLabelingError(error) });
      throw error;
    } finally { lock.current = false; setSaving(false); }
  }

  return (
    <div className={styles.editorPane}>
      {props.reference && !props.draft.explicitDone && <Alert type="info" showIcon message="上一轮参考结果 · 仍需明确完成并保存" />}
      <MultilabelImageEditor imageUrl={props.imageUrl} labels={props.labels} value={selected} onChange={setSelected}
        disabled={props.readOnly || props.disabled || uncertain || saving} />
      <div className={styles.editorFooter}>
        <Space wrap>
          {!props.readOnly && <>
            <Button disabled={props.disabled || uncertain || saving || !selected.length} onClick={() => setSelected([])}>清空选择</Button>
            <Button disabled={props.disabled || uncertain || saving} loading={saving} onClick={() => { void save(false).catch(() => undefined); }}>保存草稿</Button>
            <Button type="primary" disabled={props.disabled || uncertain || saving || (!selected.length && !props.allowEmpty)} loading={saving} onClick={() => { void save(true).catch(() => undefined); }}>标记完成并保存</Button>
          </>}
          {props.footerActions}
        </Space>
      </div>
    </div>
  );
});
