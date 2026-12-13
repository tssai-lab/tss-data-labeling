import AiPromptField, { validateAiPrompt } from './AiPromptField';
import { specVersionName } from './presentation';
import BusinessTemplatePicker from './BusinessTemplatePicker';
import { Alert, Button, Card, Input, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { LabelDefinitionEditor } from './LabelDefinitionEditor';
import { CompletionRule, InlineHeading, SpecSaveButton, SpecSection, specificationVersionNote } from './SpecSettingsUi';
import { operationKey, post } from '@/services/labeling';
import type { NativeProject, NativeSample, NativeSpec } from '@/services/nativeLabeling';
import RecordDataEditor from './RecordDataEditor';

type Label = { id: string; name: string };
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
  const templateId = structured ? 'structured-entity-extraction' : 'semi-structured-relation-annotation';
  const resultFormat = structured ? 'structured-entity-result-v1' : 'semi-structured-relation-result-v1';
  const resultSchemaId = structured ? 'structured-entity-result@1.0.0' : 'semi-structured-relation-result@1.0.0';
  const [entities, setEntities] = useState<Label[]>([]);
  const [relations, setRelations] = useState<Label[]>([]);
  // 仅恢复已保存的配置；旧结构化规范可能只在 labels 中保存实体类型。
  const savedEntities = version?.editorConfig?.entityLabels ?? (structured ? version?.labels : undefined) ?? [];
  const [instructions, setInstructions] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [sampleId, setSampleId] = useState('');
  const [presetId, setPresetId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const locked = !['DRAFT', 'OPEN'].includes(project.status);
  const labels = structured ? entities : relations;
  const setLabels = structured ? setEntities : setRelations;
  const validLabels = (items: Label[]): boolean => items.length > 0 &&
    items.every((label) => label.id && label.name.trim()) &&
    new Set(items.map((label) => label.id)).size === items.length &&
    new Set(items.map((label) => label.name.trim())).size === items.length;
  const valid = validLabels(labels) && (structured || validLabels(entities));

  useEffect(() => {
    setEntities(savedEntities.map(({ id, name }) => ({ id, name })));
    setRelations(structured ? [] : (version?.labels || []).map(({ id, name }) => ({ id, name })));
    setInstructions(version?.instructions || '');
    setAiPrompt(version?.editorConfig?.aiPrompt || '');
    setAllowEmpty(!!version?.editorConfig?.completion?.allowEmpty);
    setError('');
    setPresetId(undefined);
    dirty.current = false;
  }, [project.projectId, version?.specVersionId]);

  useEffect(() => {
    onGuard(() => !dirty.current || window.confirm('标注设置尚未保存，是否放弃并离开？'));
    return () => onGuard(() => true);
  }, [project.projectId, onGuard]);

  const updateLabels = (next: Label[]) => {
    dirty.current = true;
    setLabels(next);
  };
  const normalizedLabels = (items: Label[]) => items.map(({ id, name }) => ({ id, name: name.trim() }));
  const aiPromptError = validateAiPrompt(aiPrompt);
  const unchanged = !!version && instructions === (version.instructions || '') &&
    aiPrompt.trim() === (version.editorConfig?.aiPrompt || '').trim() &&
    allowEmpty === !!version.editorConfig?.completion?.allowEmpty &&
    JSON.stringify(normalizedLabels(labels)) === JSON.stringify(normalizedLabels(version.labels)) &&
    JSON.stringify(normalizedLabels(entities)) ===
      JSON.stringify(normalizedLabels(savedEntities));
  const save = async () => {
    if (locked || saving || !valid || !!aiPromptError || unchanged) return;
    setSaving(true);
    setError('');
    try {
      const saved = await post<NativeSpec>(`/projects/${project.projectId}/spec-versions`, {
        taskType: project.taskType,
        templateId: version?.templateId || project.templateId || templateId,
        templateVersion: version?.templateVersion || project.templateVersion || '1.0.0',
        schemaVersion: resultFormat,
        labels: labels.map((label) => ({ ...label, name: label.name.trim() })),
        instructions,
        editorConfig: {
          ...version?.editorConfig,
          aiPrompt: aiPrompt.trim(),
          configVersion: 1,
          entityLabels: entities.map((label) => ({ ...label, name: label.name.trim() })),
          validation: version?.editorConfig?.validation ?? { schema: {}, fieldMapping: {}, blockOnErrors: false },
          completion: { ...version?.editorConfig?.completion, allowEmpty },
        },
      }, operationKey());
      dirty.current = false;
      refresh(saved.specVersionId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };
  const selected = samples.find((sample) => sample.sampleId === sampleId) || samples[0];

  return (
    <Card title="标注设置">
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        {locked ? <Alert showIcon type="info" message="当前项目只读" description="已冻结的标注规范仅供查看，不能修改。" /> : (
          <SpecSection>
            <InlineHeading title="配置标注规范" description={specificationVersionNote} />
            <Space>
              <Typography.Text>正在编辑</Typography.Text>
              <Select aria-label="选择要编辑的规范版本" style={{ minWidth: 180 }} value={version?.specVersionId} placeholder="尚未保存规范" disabled={!specVersions.length} onChange={onVersionChange}
                options={specVersions.filter((item) => item.schemaVersion === resultFormat).map((item) => ({ value: item.specVersionId, label: specVersionName(item.versionNo) }))} />
            </Space>
          </SpecSection>
        )}
        {error && <Alert showIcon type="error" message={error} />}
        <BusinessTemplatePicker
          project={project} samples={samples}
          templateId={version?.templateId || project.templateId || templateId}
          templateVersion={version?.templateVersion || project.templateVersion || '1.0.0'}
          selectedId={presetId} disabled={locked || saving}
          hasUnsavedChanges={() => dirty.current}
          onApply={(preset) => {
            setEntities((structured ? preset.labels : preset.entityLabels || []).map((label) => ({ ...label })));
            if (!structured) setRelations(preset.labels.map((label) => ({ ...label })));
            setInstructions(preset.instructions); setAllowEmpty(!!preset.completion?.allowEmpty);
            setPresetId(preset.id); dirty.current = true;
          }}
          onClear={() => {
            setEntities([]); setRelations([]); setInstructions(''); setAllowEmpty(false);
            setPresetId(undefined); dirty.current = true;
          }}
        />
        <SpecSection>
          <InlineHeading title="保存新规范" description="修改类型和标注说明后，保存为新的规范版本。" hover />
          <Card size="small" title={<InlineHeading title="实体类型" description={structured ? '标注员在记录文本中选中片段并指定实体类型。' : '关系端点可以使用字段或已标记的实体。'} hover />}>
            <LabelDefinitionEditor title="" addLabel="添加实体类型" labels={entities} disabled={locked || saving}
              createId={() => `entity-${operationKey()}`}
              onChange={(next) => { dirty.current = true; setEntities(next); }} />
          </Card>
          {!structured && <Card size="small" title="关系类型">
            <LabelDefinitionEditor title="" addLabel="添加关系类型" labels={relations} disabled={locked || saving}
              createId={() => `relation-${operationKey()}`}
              onChange={(next) => { dirty.current = true; setRelations(next); }} />
          </Card>}
        <Card size="small" title="标注说明">
          <Input.TextArea aria-label="标注说明" value={instructions} disabled={locked || saving} rows={4} onChange={(event) => { dirty.current = true; setInstructions(event.target.value); }} />
          <AiPromptField value={aiPrompt} instructions={instructions} disabled={locked || saving}
            error={aiPromptError} onChange={(value) => { dirty.current = true; setAiPrompt(value); }} />
          <CompletionRule checked={allowEmpty} disabled={locked || saving} onChange={(checked) => { dirty.current = true; setAllowEmpty(checked); }} />
        </Card>
        {!locked && <SpecSaveButton valid={valid && !aiPromptError} validationMessage={aiPromptError} unchanged={unchanged} saving={saving} onSave={() => void save()} />}
        </SpecSection>

        <Card title={structured ? '实体抽取界面预览' : '关系标注界面预览'}>
          <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 12 }}>
            <Typography.Text type="secondary">{selected ? selected.metadata.displayName || selected.sourcePath : '暂无可预览样本'}</Typography.Text>
            <Select aria-label="选择预览样本" value={selected?.sampleId} placeholder="暂无样本" onChange={setSampleId} options={samples.map((sample) => ({ value: sample.sampleId, label: sample.metadata.displayName || sample.sourcePath }))} />
          </Space>
          {selected && <RecordDataEditor
            key={`${selected.sampleId}:${version?.specVersionId || 'preview'}`}
            path={`/projects/${project.projectId}/samples/${selected.sampleId}/data`}
            mode={structured ? 'entity' : 'relation'}
            resultSchemaId={version?.resultSchemaId || resultSchemaId}
            entityLabels={entities}
            relationLabels={structured ? [] : relations}
            instructions={instructions}
            readOnly
            allowEmpty={allowEmpty}
          />}
        </Card>
      </Space>
    </Card>
  );
}
