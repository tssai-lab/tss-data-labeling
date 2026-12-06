import {
  Alert,
  Button,
  Card,
  Input,
  Select,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import { annotationId } from '@/services/annotationId.mjs';
import RecordTable from './RecordTable';
import {
  AnnotationInstructions,
  DraftFeedback,
  useAnnotationDraft,
  useRecordInput,
  type RangeResult,
  type RecordEditorProps,
} from './recordEditing';
import styles from './recordWorkbench.less';

export default function StructuredRangeEditor(props: RecordEditorProps) {
  const { input, inputError, retry } = useRecordInput(props.path);
  const draft = useAnnotationDraft<RangeResult>(
    {
      schemaVersion: props.resultSchemaId,
      marks: props.result?.marks || [],
      notes: props.result?.notes || '',
    },
    props.path,
    props,
  );
  const [scope, setScope] = useState<'row' | 'cells'>('row');
  const [paths, setPaths] = useState<string[]>([]);
  const [label, setLabel] = useState<string>();
  useEffect(() => {
    setScope('row');
    setPaths([]);
    setLabel(undefined);
  }, [props.path]);
  const labels = props.entityLabels || [];
  const apply = () => {
    if (!label || (scope === 'cells' && !paths.length)) return;
    const targets = scope === 'row' ? [] : [...paths].sort();
    const existing = draft.value.marks.find(
      (mark) =>
        mark.scope === scope &&
        JSON.stringify([...mark.paths].sort()) === JSON.stringify(targets),
    );
    const mark = {
      id: existing?.id || annotationId(),
      scope,
      paths: targets,
      labelId: label,
    };
    draft.update({
      ...draft.value,
      marks: existing
        ? draft.value.marks.map((item) => (item.id === mark.id ? mark : item))
        : [...draft.value.marks, mark],
    });
  };
  if (!input)
    return inputError ? (
      <Alert
        type="error"
        message={inputError}
        action={<Button onClick={retry}>重试</Button>}
      />
    ) : (
      <Spin tip="正在读取表格">
        <div style={{ height: 160 }} />
      </Spin>
    );
  return (
    <div className={styles.workbench}>
      {props.navigation}
      <AnnotationInstructions instructions={props.instructions} />
      <DraftFeedback error={draft.error} />
      <Card title="整行 / 单元格标注" extra={<Tag>来源第 {input.sourceRow} 行</Tag>}>
        {!props.readOnly && <Typography.Paragraph type="secondary">
          整行标注：选择标签后点击“标注整行”。字段标注：点击当前行的一个或多个单元格，再应用标签。两类标注分别保留。
        </Typography.Paragraph>}
        <RecordTable
          input={input}
          path={props.path}
          selectedPaths={paths}
          readOnly={props.readOnly || draft.saving}
          onToggle={(path) => {
            setScope('cells');
            setPaths((current) =>
              current.includes(path)
                ? current.filter((item) => item !== path)
                : [...current, path],
            );
          }}
          onSampleChange={props.onSampleChange}
        />
        {!props.readOnly && (
          <Space wrap className={styles.toolbar}>
            <Select
              aria-label="标注范围"
              value={scope}
              options={[
                { value: 'row', label: '整行标注' },
                { value: 'cells', label: '单元格 / 多字段标注' },
              ]}
              onChange={setScope}
            />
            <Typography.Text>
              {scope === 'row'
                ? `第 ${input.sourceRow} 行`
                : `已选 ${paths.length} 个字段`}
            </Typography.Text>
            <Select
              aria-label="范围标签"
              placeholder="选择标签"
              value={label}
              options={labels.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
              onChange={setLabel}
              style={{ minWidth: 160 }}
            />
            <Button
              onClick={apply}
              disabled={
                !label || (scope === 'cells' && !paths.length) || draft.saving
              }
            >
              {scope === 'row' ? '标注整行' : '标注所选字段'}
            </Button>
            <Button disabled={!paths.length} onClick={() => setPaths([])}>
              清空选择
            </Button>
          </Space>
        )}
      </Card>
      <Card title={`当前行标注 · ${draft.value.marks.length}`}>
        {!draft.value.marks.length && (
          <Typography.Text type="secondary">
            尚未标注。点击当前行的单元格选择字段，或选择整行。
          </Typography.Text>
        )}
        {draft.value.marks.map((mark) => (
          <Space key={mark.id} wrap className={styles.markRow}>
            <Typography.Text>
              {mark.scope === 'row'
                ? '整行'
                : mark.paths
                    .map((path) =>
                      path.slice(1).replace(/~1/g, '/').replace(/~0/g, '~'),
                    )
                    .join('、')}
            </Typography.Text>
            <Select
              aria-label={`修改范围标签 ${mark.id}`}
              value={mark.labelId}
              disabled={props.readOnly || draft.saving}
              options={labels.map((item) => ({
                value: item.id,
                label: item.name,
              }))}
              onChange={(labelId) =>
                draft.update({
                  ...draft.value,
                  marks: draft.value.marks.map((item) =>
                    item.id === mark.id ? { ...item, labelId } : item,
                  ),
                })
              }
            />
            {!props.readOnly && (
              <Button
                type="link"
                danger
                onClick={() =>
                  draft.update({
                    ...draft.value,
                    marks: draft.value.marks.filter(
                      (item) => item.id !== mark.id,
                    ),
                  })
                }
              >
                删除
              </Button>
            )}
          </Space>
        ))}
      </Card>
      {!props.readOnly && (
        <>
          <Input.TextArea
            aria-label="标注备注"
            placeholder="备注（可选）"
            value={draft.value.notes}
            onChange={(event) =>
              draft.update({ ...draft.value, notes: event.target.value })
            }
          />
          <Space wrap>
            <Button
              loading={draft.saving}
              onClick={() => void draft.save(false, input.inputHash)}
            >
              {props.onSave ? '保存草稿' : '试标预览'}
            </Button>
            {props.onSave && (
              <Button
                type="primary"
                loading={draft.saving}
                disabled={!props.allowEmpty && !draft.value.marks.length}
                onClick={() => void draft.save(true, input.inputHash)}
              >
                标记完成并保存
              </Button>
            )}
          </Space>
        </>
      )}
      {props.footerActions}
    </div>
  );
}
