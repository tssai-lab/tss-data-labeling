import { Alert, Button, Space } from 'antd';
import { type ReactNode, forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { initialClassification } from '@/services/classificationEditor.mjs';
import { describeLabelingError } from '@/services/labeling';
import type { Draft } from '@/services/labelingTasks';
import ClassificationImageEditor from './ClassificationImageEditor';
import styles from './annotationWorkspace.less';

export type EditorIdentity = {
  assignmentId: string;
  sampleId: string;
  specVersionId: string;
};
export type ClassificationDraft = {
  revision: number;
  explicitDone: boolean;
  resultFormat: 'image-classification-v1' | 'image-multilabel-v1';
  result: { labelId?: string; labelIds?: string[] };
};
export type SaveInput = {
  baseRevision: number;
  explicitDone: boolean;
  resultFormat: 'image-classification-v1' | 'image-multilabel-v1';
  result: { labelId?: string; labelIds?: string[] };
};
export type EditorState = EditorIdentity & {
  dirty: boolean;
  saving: boolean;
  valid: boolean;
  explicitDone: boolean;
  revision: number;
};
export type ClassificationAssistantEditor = {
  revision: number;
  editVersion: number;
  blocked: boolean;
  hasWork: boolean;
};

export type ClassificationEditorProps = EditorIdentity & {
  footerActions?: ReactNode;
  renderAssistant?: (editor: {
    disabled: boolean;
    readEditor: () => ClassificationAssistantEditor;
    applyLabel: (labelId: string) => void;
  }) => ReactNode;
  allowEmpty?: boolean;
  imageUrl: string;
  labels: ReadonlyArray<{ id: string; name: string }>;
  instructions: string;
  draft: ClassificationDraft;
  reference: {
    resultId?: string;
    result: { labelId?: string; labelIds?: string[] };
    sourceKind: 'HUMAN' | 'AI' | 'OWNER' | 'AGGREGATION';
    modelVersion?: string;
    confidence?: number | null;
  } | null;
  readOnly: boolean;
  disabled?: boolean;
  onStateChange: (state: EditorState) => void;
  onSave: (input: SaveInput) => Promise<Draft>;
  onError: (error: { code: string; message: string }) => void;
};
export type ClassificationEditorHandle = { getState: () => EditorState };

// 分类结果直接使用冻结规范的标签编号，不依赖 XML 编辑器转换。
export default forwardRef<ClassificationEditorHandle, ClassificationEditorProps>(function ClassificationEditorAdapter(props, ref) {
  const lock = useRef(false);
  const [uncertain, setUncertain] = useState(false);
  const [saving, setSaving] = useState(false);
  const initial = initialClassification(props.draft, props.reference, props.labels);
  const [selected, setSelected] = useState(initial.labelId);
  const selectedRef = useRef(selected);
  const editVersion = useRef(0);
  function getState(): EditorState {
    const current = selectedRef.current;
    const modified = current !== initial.labelId;
    return {
      assignmentId: props.assignmentId,
      sampleId: props.sampleId,
      specVersionId: props.specVersionId,
      dirty: modified,
      saving: lock.current || saving,
      valid: (!current && !!props.allowEmpty) || props.labels.some((label) => label.id === current),
      explicitDone: modified ? false : props.draft.explicitDone,
      revision: props.draft.revision,
    };
  }
  function changeSelection(labelId: string): void {
    if (selectedRef.current !== labelId) editVersion.current += 1;
    selectedRef.current = labelId;
    setSelected(labelId);
    props.onStateChange(getState());
  }
  useImperativeHandle(ref, () => ({ getState }));
  useEffect(() => { props.onStateChange(getState()); }, [selected, saving, uncertain, props.draft]);
  useEffect(() => {
    selectedRef.current = initial.labelId;
    setSelected(initial.labelId);
    setUncertain(false);
  }, [props.sampleId, props.draft.revision, props.draft.result.labelId]);

  async function save(done: boolean): Promise<void> {
    if (props.readOnly || props.disabled || lock.current || uncertain) throw new Error('当前任务不能保存，请先核对草稿状态');
    if (done && !getState().valid) throw new Error('请先选择一个分类标签');
    const input: SaveInput = {
      baseRevision: props.draft.revision,
      explicitDone: done,
      resultFormat: 'image-classification-v1',
      result: selected ? { labelId: selected } : {},
    };
    lock.current = true;
    setSaving(true);
    try {
      const result = await props.onSave(input);
      if (result.assignmentId !== props.assignmentId || result.sampleId !== props.sampleId ||
          !Number.isSafeInteger(result.revision) || result.revision <= input.baseRevision ||
          result.resultFormat !== input.resultFormat || result.result.labelId !== input.result.labelId ||
          result.explicitDone !== input.explicitDone) throw new Error('草稿回执不匹配，请重新读取');
    } catch (error) {
      setUncertain(true);
      props.onError({ code: 'DRAFT_SAVE_UNCONFIRMED', message: describeLabelingError(error) });
      throw error;
    } finally { lock.current = false; setSaving(false); }
  }
  const disabled = Boolean(props.readOnly || props.disabled || uncertain || saving);
  const editor = (
    <ClassificationImageEditor
      imageUrl={props.imageUrl}
      labels={props.labels}
      value={selected}
      onChange={changeSelection}
      disabled={disabled}
    />
  );

  return (
    <div className={styles.editorPane}>
      {initial.referenceShown && !props.draft.explicitDone && <Alert type="info" showIcon message="上一轮参考结果 · 仍需明确完成并保存" />}
      {props.renderAssistant ? (
        <div className={styles.classificationWithAssistant}>
          {editor}
          {props.renderAssistant({
            disabled,
            readEditor: () => ({
              revision: props.draft.revision,
              editVersion: editVersion.current,
              blocked: disabled || lock.current,
              hasWork: props.draft.revision > 0 || props.draft.explicitDone || Boolean(selectedRef.current),
            }),
            applyLabel: changeSelection,
          })}
        </div>
      ) : editor}
      {(props.instructions || !props.readOnly || props.footerActions) && (
        <div className={styles.editorFooter}>
          <Space wrap>
            {!props.readOnly && <>
              <Button disabled={props.disabled || uncertain || saving || !selected} onClick={() => changeSelection('')}>清空选择</Button>
              <Button disabled={props.disabled || uncertain || saving} loading={saving} onClick={() => { void save(false).catch(() => undefined); }}>保存草稿</Button>
              <Button type="primary" disabled={props.disabled || uncertain || saving || (!selected && !props.allowEmpty)} loading={saving} onClick={() => { void save(true).catch(() => undefined); }}>标记完成并保存</Button>
            </>}
            {props.footerActions}
          </Space>
        </div>
      )}
    </div>
  );
});
