import { copySpecificationDraft, sameSpecificationDraft, specificationFromDraft, validSpecificationLabels } from '@/services/specificationDraft';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  Select,
  Space,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError, operationKey, post } from '@/services/labeling';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import { BusinessPresetPicker, SpecSettingsFrame } from './SpecSettingsFrame';
import { LabelDefinitionEditor, type Label } from './recordEditing';
import FrozenResultEditor from './FrozenResultEditor';

export default function RecordDataSpecSettings({
  project,
  samples,
  version,
  specVersions,
  onVersionChange,
  refresh,
  onGuard,
}: {
  project: NativeProject;
  samples: NativeSample[];
  version?: NativeSpec;
  specVersions: NativeSpec[];
  onVersionChange: (id: string) => void;
  refresh: (id?: string) => void;
  onGuard: (guard: () => boolean) => void;
}) {
  const structured = project.taskType === 'STRUCTURED';
  const [method, setMethod] = useState(
    structured
      ? 'structured-range-annotation'
      : 'semi-structured-relation-annotation',
  );
  const [labels, setLabels] = useState<Label[]>([]);
  const [entities, setEntities] = useState<Label[]>([]);
  const [instructions, setInstructions] = useState('');
  const [allowEmpty, setAllowEmpty] = useState(false),
    [saving, setSaving] = useState(false);
  const [sampleId, setSampleId] = useState(''),
    [error, setError] = useState('');
  const [presetId, setPresetId] = useState<string>();
  const dirty = useRef(false),
    locked = !['DRAFT', 'OPEN'].includes(project.status);
  const draft = { labels, entityLabels: structured ? labels : entities, instructions, completion: { allowEmpty } };
  const binding = { taskType: project.taskType, templateId: structured ? (method === 'semi-structured-relation-annotation' ? 'structured-range-annotation' : method) : 'semi-structured-relation-annotation', templateVersion: version?.templateId === method ? version.templateVersion || '1.0.0' : '1.0.0' };
  const request = specificationFromDraft(binding, draft, { validation: { schema: {}, fieldMapping: {}, blockOnErrors: false } });
  const valid = validSpecificationLabels(labels) && (structured || validSpecificationLabels(entities));
  useEffect(() => {
    setMethod(
      version?.templateId ||
        (structured
          ? 'structured-range-annotation'
          : 'semi-structured-relation-annotation'),
    );
    setLabels((version?.labels || []).map(({ id, name }) => ({ id, name })));
    setEntities(
      (version?.editorConfig.entityLabels || []).map(({ id, name }) => ({
        id,
        name,
      })),
    );
    setInstructions(version?.instructions || '');
    setAllowEmpty(!!version?.editorConfig.completion?.allowEmpty);
    setError('');
    setPresetId(undefined);
    dirty.current = false;
  }, [project.projectId, version?.specVersionId]);
  useEffect(() => {
    onGuard(
      () =>
        !saving &&
        (!dirty.current ||
          window.confirm('标注规范尚未保存，是否放弃并离开？')),
    );
    return () => onGuard(() => true);
  }, [onGuard, saving]);
  const changed = () => {
    dirty.current = true;
    setPresetId(undefined);
  };
  const unchanged = !!version && method === version.templateId && sameSpecificationDraft(draft, {
    labels: version.labels, entityLabels: structured ? version.labels : version.editorConfig?.entityLabels,
    instructions: version.instructions || '', completion: version.editorConfig?.completion,
  });
  const save = async () => {
    if (locked || saving || !valid || unchanged) return;
    setSaving(true);
    setError('');
    try {
      const result = await post<NativeSpec>(
        `/projects/${project.projectId}/spec-versions`,
        request,
        operationKey(),
      );
      dirty.current = false;
      refresh(result.specVersionId);
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      setSaving(false);
    }
  };
  const selected =
    samples.find((sample) => sample.sampleId === sampleId) || samples[0];
  return (
    <SpecSettingsFrame>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <Typography.Paragraph type="secondary">
          保存后生成新规范版本，已发布任务继续使用原版本。
        </Typography.Paragraph>
        <Space wrap>
          <Typography.Text>正在编辑</Typography.Text>
          <Select
            aria-label="选择规范版本"
            value={version?.specVersionId}
            placeholder="尚未保存规范"
            onChange={onVersionChange}
            options={specVersions.map((item) => ({
              value: item.specVersionId,
              label: `第 ${item.versionNo} 版`,
            }))}
          />
          {structured && (
            <Select
              aria-label="结构化标注方式"
              value={method}
              disabled={locked || saving}
              options={[
                { value: 'structured-range-annotation', label: '整行 / 单元格标注' },
                {
                  value: 'structured-entity-extraction',
                  label: '文本实体抽取（兼容）',
                },
              ]}
              onChange={(value) => {
                setMethod(value);
                changed();
              }}
            />
          )}
        </Space>
        {locked && <Alert type="info" message="当前项目只读" />}
        {error && <Alert type="error" showIcon message={error} />}
        {!locked && (
          <BusinessPresetPicker
            project={project}
            samples={samples}
            templateId={method}
            templateVersion={binding.templateVersion}
            hasUnsavedChanges={() => dirty.current}
            selectedId={presetId}
            disabled={saving}
            onApply={(value) => {
              changed();
              setPresetId(value.id);
              setMethod(value.templateId);
              const next = copySpecificationDraft(value);
              setLabels([...next.labels]); setEntities([...(next.entityLabels || [])]);
              setInstructions(next.instructions); setAllowEmpty(!!next.completion?.allowEmpty);
            }}
            onClear={() => {
              changed();
              setLabels([]);
              if (!structured) setEntities([]);
              setInstructions('');
            }}
          />
        )}
        {!structured && (
          <LabelDefinitionEditor
            title="实体类型"
            labels={entities}
            disabled={locked || saving}
            onChange={(value) => {
              changed();
              setEntities(value);
            }}
          />
        )}
        <LabelDefinitionEditor
          title={structured ? '标签定义' : '关系类型'}
          labels={labels}
          disabled={locked || saving}
          onChange={(value) => {
            changed();
            setLabels(value);
          }}
        />
        <section>
          <Typography.Title level={5}>标注说明</Typography.Title>
          <Input.TextArea
            aria-label="标注说明"
            rows={5}
            value={instructions}
            disabled={locked || saving}
            onChange={(event) => {
              changed();
              setInstructions(event.target.value);
            }}
          />
          <Typography.Title level={5}>完成要求</Typography.Title>
          <Checkbox
            checked={allowEmpty}
            disabled={locked || saving}
            onChange={(event) => {
              changed();
              setAllowEmpty(event.target.checked);
            }}
          >
            允许提交无标注结果
          </Checkbox>
        </section>
        {!locked && (
          <Button
            type="primary"
            disabled={!valid || saving || unchanged}
            loading={saving}
            onClick={() => void save()}
          >
            保存为新规范版本
          </Button>
        )}
        {unchanged && <Typography.Text type="secondary">配置内容未变化，无需保存新版本。</Typography.Text>}
        <Card title={structured ? '表格标注界面预览' : '关系标注界面预览'}>
          <Space wrap style={{ marginBottom: 16 }}>
            <Select
              aria-label="选择预览样本"
              value={selected?.sampleId}
              placeholder="暂无样本"
              style={{ minWidth: 240, maxWidth: '100%' }}
              onChange={setSampleId}
              options={samples.map((sample) => ({
                value: sample.sampleId,
                label: sample.metadata.displayName || sample.sourcePath,
              }))}
            />
            <Typography.Text type="secondary">
              可试标，不写入任务结果
            </Typography.Text>
          </Space>
          {selected ? (
            <FrozenResultEditor key={`${selected.sampleId}:${method}`} spec={request}
              path={`/projects/${project.projectId}/samples/${selected.sampleId}/data`}
              readOnly={locked} onSampleChange={setSampleId} />
          ) : (
            <Typography.Text type="secondary">导入样本后可预览</Typography.Text>
          )}
        </Card>
      </Space>
    </SpecSettingsFrame>
  );
}
