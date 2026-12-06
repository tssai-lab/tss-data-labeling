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
import { useEffect, useMemo, useState } from 'react';
import { annotationId } from '@/services/annotationId.mjs';
import DocumentViews from './DocumentViews';
import RecordTable from './RecordTable';
import {
  AnnotationInstructions,
  DraftFeedback,
  fieldsOf,
  fieldText,
  useAnnotationDraft,
  useRecordInput,
  type RecordEditorProps,
  type RecordResult,
} from './recordEditing';
import styles from './recordWorkbench.less';

export default function RecordDataEditor(props: RecordEditorProps) {
  const {
    path,
    mode = 'entity',
    resultSchemaId,
    entityLabels = [],
    relationLabels = [],
    readOnly,
  } = props;
  const { input, inputError, retry } = useRecordInput(path);
  const draft = useAnnotationDraft<RecordResult>(
    {
      schemaVersion: resultSchemaId,
      entities: props.result?.entities || [],
      relations: props.result?.relations || [],
      notes: props.result?.notes || '',
    },
    path,
    props,
  );
  const [selection, setSelection] = useState<{
    path: string;
    start: number;
    end: number;
  }>();
  const [fieldLabels, setFieldLabels] = useState<Record<string, string>>({});
  const [relationLabel, setRelationLabel] = useState<string>();
  const [from, setFrom] = useState<string>(),
    [to, setTo] = useState<string>();
  const fields = useMemo(() => fieldsOf(input?.record), [input?.record]);
  useEffect(() => {
    setSelection(undefined);
    setFieldLabels({});
    setFrom(undefined);
    setTo(undefined);
    setRelationLabel(undefined);
  }, [path]);
  const selectedField = fields.find((field) => field.path === selection?.path);
  const currentLabel = selection ? fieldLabels[selection.path] : undefined;
  const select = (value: { path: string; start: number; end: number }) => {
    setSelection(value);
    draft.setError('');
  };
  const addEntity = () => {
    if (!selection || typeof selectedField?.value !== 'string') {
      draft.setError('请先在文本字段中拖选要标注的文字');
      return;
    }
    if (!currentLabel || !entityLabels.some(label => label.id === currentLabel)) {
      draft.setError('请选择所选片段的实体类型');
      return;
    }
    const text = selectedField.value;
    const splitPair = (offset: number) =>
      offset > 0 &&
      offset < text.length &&
      /[\uD800-\uDBFF]/.test(text[offset - 1]) &&
      /[\uDC00-\uDFFF]/.test(text[offset]);
    if (
      selection.start < 0 || selection.end > text.length || selection.start >= selection.end ||
      splitPair(selection.start) ||
      splitPair(selection.end)
    ) {
      draft.setError('请选择完整的文本字符');
      return;
    }
    try {
      const id = annotationId();
      draft.update({
        ...draft.value,
        entities: [
          ...draft.value.entities,
          { id, ...selection, labelId: currentLabel },
        ],
      });
      setSelection(undefined);
    } catch {
      draft.setError('无法创建标注标识，请刷新页面后重试');
    }
  };
  const removeEntity = (id: string) =>
    draft.update({
      ...draft.value,
      entities: draft.value.entities.filter((item) => item.id !== id),
      relations: draft.value.relations.filter(
        (item) => item.from !== id && item.to !== id,
      ),
    });
  const options = [
    ...fields.map((field) => ({
      value: `field:${field.path}`,
      label: `字段 ${field.path || '根节点'}：${fieldText(field.value)?.slice(0, 40)}`,
    })),
    ...draft.value.entities.map((entity) => {
      const text = fields.find((field) => field.path === entity.path)?.value;
      return {
        value: `entity:${entity.id}`,
        label: `实体 ${entityLabels.find((label) => label.id === entity.labelId)?.name || entity.labelId}：${typeof text === 'string' ? text.slice(entity.start, entity.end) : ''}`,
      };
    }),
  ];
  const endpointLabel = (value: string) =>
    options.find(
      (item) =>
        item.value === `entity:${value}` || item.value === `field:${value}`,
    )?.label || value;
  const leaf = (pointer: string, value: unknown) => (
    <>
      {typeof value === 'string' ? (
        <Input.TextArea
          aria-label={`字段内容 ${pointer || '根节点'}`}
          value={value}
          readOnly
          autoSize={{ minRows: 1, maxRows: 6 }}
          onSelect={(event) => {
            const target = event.currentTarget;
            if (target.selectionStart < target.selectionEnd)
              select({
                path: pointer,
                start: target.selectionStart,
                end: target.selectionEnd,
              });
          }}
        />
      ) : (
        <Typography.Paragraph code>{fieldText(value)}</Typography.Paragraph>
      )}
      {!readOnly && typeof value === 'string' && (
        <Space wrap style={{ marginTop: 8 }}>
          <Select
            aria-label={`实体类型 ${pointer || '根节点'}`}
            placeholder="选择此字段的实体类型"
            value={fieldLabels[pointer]}
            options={entityLabels.map((label) => ({ value: label.id, label: label.name }))}
            onChange={(labelId) => setFieldLabels((current) => ({ ...current, [pointer]: labelId }))}
            style={{ minWidth: 180 }}
            disabled={draft.saving}
          />
          {mode === 'entity' && <Button
            disabled={selection?.path !== pointer || !fieldLabels[pointer] || draft.saving}
            onMouseDown={event => event.preventDefault()}
            onClick={addEntity}>标记所选实体</Button>}
        </Space>
      )}
      <Space wrap style={{ marginTop: 8 }}>
        {draft.value.entities
          .filter((entity) => entity.path === pointer)
          .map((entity) => (
            <Space key={entity.id} size={4}>
              <Tag>
                {typeof value === 'string'
                  ? value.slice(entity.start, entity.end)
                  : ''}
              </Tag>
              <Select
                aria-label={`修改实体标签 ${entity.id}`}
                value={entity.labelId}
                disabled={readOnly || draft.saving}
                style={{ minWidth: 120 }}
                options={entityLabels.map((label) => ({
                  value: label.id,
                  label: label.name,
                }))}
                onChange={(labelId) =>
                  draft.update({
                    ...draft.value,
                    entities: draft.value.entities.map((item) =>
                      item.id === entity.id ? { ...item, labelId } : item,
                    ),
                  })
                }
              />
              {!readOnly && (
                <Button
                  type="link"
                  danger
                  onClick={() => removeEntity(entity.id)}
                >
                  删除
                </Button>
              )}
            </Space>
          ))}
      </Space>
    </>
  );
  if (!input)
    return inputError ? (
      <Alert
        type="error"
        message={inputError}
        action={<Button onClick={retry}>重试</Button>}
      />
    ) : (
      <Spin tip="正在读取记录样本">
        <div style={{ height: 160 }} />
      </Spin>
    );
  const complete =
    props.allowEmpty ||
    (mode === 'entity'
      ? draft.value.entities.length > 0
      : draft.value.relations.length > 0);
  return (
    <div className={styles.workbench}>
      {props.navigation}
      <AnnotationInstructions instructions={props.instructions} />
      <DraftFeedback error={draft.error} />
      {mode === 'entity' && !readOnly && <Alert type="info" showIcon
        message="拖选字段文字，选择实体类型，再点击该字段的“标记所选实体”"
        description="需要整行或单元格标注时，由需求方在项目标注设置选择“整行 / 单元格标注”并发布新任务。当前任务使用发布时的实体抽取规范。" />}
      <Card
        title={input.displayName || input.sourcePath}
        extra={<Tag>{mode === 'entity' ? '实体抽取（兼容）' : '关系标注'}</Tag>}
      >
        {mode === 'relation' ? (
          <DocumentViews
            input={input}
            path={path}
            entities={draft.value.entities}
            renderLeaf={leaf}
            onSelection={select}
            onError={draft.setError}
          />
        ) : (
          <>
            <RecordTable
              input={input}
              path={path}
              readOnly
              onSampleChange={props.onSampleChange}
            />
            {fields.map((field) => (
              <div className={styles.leaf} key={field.path}>
                <Typography.Text code>{field.path || '根节点'}</Typography.Text>
                {leaf(field.path, field.value)}
              </div>
            ))}
          </>
        )}
      </Card>
      {!readOnly && mode === 'relation' && (
        <Card size="small" title="标记文本实体">
          <Space wrap>
            <Typography.Text>
              {selection && typeof selectedField?.value === 'string'
                ? `已选 ${selection.path || '根节点'}：${selectedField.value.slice(selection.start, selection.end)}`
                : '在树形字段或原文中选中文字'}
            </Typography.Text>
            <Select
              aria-label="所选实体类型"
              placeholder="实体类型"
              value={currentLabel}
              style={{ minWidth: 160 }}
              options={entityLabels.map((label) => ({
                value: label.id,
                label: label.name,
              }))}
              onChange={(labelId) => {
                if (selection)
                  setFieldLabels((current) => ({
                    ...current,
                    [selection.path]: labelId,
                  }));
              }}
            />
            <Button
              disabled={!selection || !currentLabel || draft.saving}
              onClick={addEntity}
            >
              标记所选实体
            </Button>
          </Space>
        </Card>
      )}
      {mode === 'relation' && (
        <Card title="关系标注">
          {!readOnly && (
            <Space wrap>
              <Select
                aria-label="关系起点"
                placeholder="起点字段或实体"
                value={from}
                options={options}
                onChange={setFrom}
                showSearch
                optionFilterProp="label"
                style={{ width: 240 }}
              />
              <Select
                aria-label="关系类型"
                placeholder="关系类型"
                value={relationLabel}
                options={relationLabels.map((label) => ({
                  value: label.id,
                  label: label.name,
                }))}
                onChange={setRelationLabel}
                style={{ minWidth: 140 }}
              />
              <Select
                aria-label="关系终点"
                placeholder="终点字段或实体"
                value={to}
                options={options}
                onChange={setTo}
                showSearch
                optionFilterProp="label"
                style={{ width: 240 }}
              />
              <Button
                disabled={
                  !from || !to || from === to || !relationLabel || draft.saving
                }
                onClick={() => {
                  if (!from || !to || !relationLabel || from === to) return;
                  const resolve = (value: string) =>
                    value.slice(value.indexOf(':') + 1);
                  draft.update({
                    ...draft.value,
                    relations: [
                      ...draft.value.relations,
                      {
                        from: resolve(from),
                        to: resolve(to),
                        labelId: relationLabel,
                      },
                    ],
                  });
                  setFrom(undefined);
                  setTo(undefined);
                }}
              >
                添加关系
              </Button>
            </Space>
          )}
          {draft.value.relations.map((relation, index) => (
            <Space
              wrap
              key={JSON.stringify([
                relation.from,
                relation.to,
                relation.labelId,
              ])}
              className={styles.markRow}
            >
              <Tag>{endpointLabel(relation.from)}</Tag>
              <Select
                aria-label={`修改关系类型 ${index + 1}`}
                value={relation.labelId}
                options={relationLabels.map((label) => ({
                  value: label.id,
                  label: label.name,
                }))}
                disabled={readOnly || draft.saving}
                onChange={(labelId) =>
                  draft.update({
                    ...draft.value,
                    relations: draft.value.relations.map((item, i) =>
                      i === index ? { ...item, labelId } : item,
                    ),
                  })
                }
              />
              <Tag>{endpointLabel(relation.to)}</Tag>
              {!readOnly && (
                <Button
                  danger
                  type="link"
                  onClick={() =>
                    draft.update({
                      ...draft.value,
                      relations: draft.value.relations.filter(
                        (_, i) => i !== index,
                      ),
                    })
                  }
                >
                  删除
                </Button>
              )}
            </Space>
          ))}
          {!draft.value.relations.length && (
            <Typography.Paragraph type="secondary">
              尚未添加关系
            </Typography.Paragraph>
          )}
        </Card>
      )}
      {!readOnly && (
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
                disabled={!complete}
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

export type { RecordResult } from './recordEditing';
