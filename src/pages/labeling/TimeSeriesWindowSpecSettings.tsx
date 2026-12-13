import { specVersionName } from './presentation';
import { Alert, Button, Card, Input, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import AiPromptField, { validateAiPrompt } from './AiPromptField';
import { LabelDefinitionEditor } from './LabelDefinitionEditor';
import { CompletionRule, InlineHeading, SpecSaveButton, SpecSection, specificationVersionNote } from './SpecSettingsUi';
import { operationKey, post } from '@/services/labeling';
import type { NativeProject, NativeSample, NativeSpec } from '@/services/nativeLabeling';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import BusinessTemplatePicker from './BusinessTemplatePicker';

type Label = { id: string; name: string };

export default function TimeSeriesWindowSpecSettings({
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
  const [labels, setLabels] = useState<Label[]>([]);
  const [instructions, setInstructions] = useState('');
  const [aiPrompt, setAiPrompt] = useState('');
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [sampleId, setSampleId] = useState('');
  const [presetId, setPresetId] = useState<string>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = useRef(false);
  const locked = !['DRAFT', 'OPEN'].includes(project.status);

  useEffect(() => {
    setLabels((version?.labels || []).map(({ id, name }) => ({ id, name })));
    setInstructions(version?.instructions || '');
    setAiPrompt(version?.editorConfig?.aiPrompt || '');
    setAllowEmpty(!!version?.editorConfig?.completion?.allowEmpty);
    setPresetId(undefined);
    setError('');
    dirty.current = false;
  }, [project.projectId, version?.specVersionId]);

  useEffect(() => {
    onGuard(() => !dirty.current || window.confirm('标注设置尚未保存，是否放弃并离开？'));
    return () => onGuard(() => true);
  }, [project.projectId, onGuard]);

  const selected = samples.find((sample) => sample.sampleId === sampleId) || samples[0];
  const valid = labels.length > 0 && labels.every((label) => label.name.trim()) &&
    new Set(labels.map((label) => label.id)).size === labels.length &&
    new Set(labels.map((label) => label.name.trim())).size === labels.length;

  const aiPromptError = validateAiPrompt(aiPrompt);
  const unchanged = !!version && instructions === (version.instructions || '') &&
    aiPrompt.trim() === (version.editorConfig?.aiPrompt || '').trim() &&
    allowEmpty === !!version.editorConfig?.completion?.allowEmpty &&
    JSON.stringify(labels.map(({ id, name }) => ({ id, name: name.trim() }))) ===
      JSON.stringify(version.labels.map(({ id, name }) => ({ id, name: name.trim() })));
  const save = async () => {
    if (locked || saving || !valid || !!aiPromptError || unchanged) return;
    setSaving(true);
    setError('');
    try {
      const saved = await post<NativeSpec>(`/projects/${project.projectId}/spec-versions`, {
        taskType: project.taskType,
        templateId: version?.templateId || project.templateId || 'time-series-window',
        templateVersion: version?.templateVersion || project.templateVersion || '2.0.0',
        schemaVersion: 'time-series-window-v2',
        labels: labels.map((label) => ({ ...label, name: label.name.trim() })),
        instructions,
        editorConfig: {
          ...version?.editorConfig,
          configVersion: 1,
          aiPrompt: aiPrompt.trim(),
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

  const updateLabels = (next: Label[]) => {
    dirty.current = true;
    setLabels(next);
    setPresetId(undefined);
  };

  return (
    <Card title="标注设置">
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        {locked ? <Alert type="info" showIcon message="当前项目只读" description="标注规范仅供查看，不能修改。" /> : (
          <SpecSection>
            <InlineHeading title="配置标注规范" description={specificationVersionNote} />
            <Space>
              <Typography.Text>正在编辑</Typography.Text>
              <Select aria-label="选择要编辑的规范版本" style={{ minWidth: 180 }} value={version?.specVersionId} placeholder="尚未保存规范" disabled={!specVersions.length} onChange={onVersionChange}
                options={specVersions.filter((item) => item.schemaVersion !== 'label-studio-v1').map((item) => ({ value: item.specVersionId, label: specVersionName(item.versionNo) }))} />
            </Space>
          </SpecSection>
        )}

        <BusinessTemplatePicker
          project={project} samples={samples}
          templateId={version?.templateId || project.templateId || 'time-series-window'}
          templateVersion={version?.templateVersion || project.templateVersion || '2.0.0'}
          selectedId={presetId} disabled={locked || saving}
          hasUnsavedChanges={() => dirty.current}
          onApply={(preset) => {
            setLabels(preset.labels.map((label) => ({ ...label })));
            setInstructions(preset.instructions); setAllowEmpty(!!preset.completion?.allowEmpty);
            setPresetId(preset.id); dirty.current = true;
          }}
          onClear={() => {
            setLabels([]); setInstructions(''); setAllowEmpty(false); setPresetId(undefined);
            dirty.current = true;
          }}
        />
        <SpecSection>
          <InlineHeading title="保存新规范" description="修改标签和标注说明后，保存为新的规范版本。" hover />
          <LabelDefinitionEditor title="窗口标签" labels={labels} disabled={locked || saving}
            createId={() => `label-${operationKey()}`} onChange={updateLabels} />

        <section>
          <Typography.Title level={5}>标注说明</Typography.Title>
          <Input.TextArea aria-label="标注说明" value={instructions} disabled={locked || saving} rows={4}
            onChange={(event) => { dirty.current = true; setInstructions(event.target.value); setPresetId(undefined); }} />
          <AiPromptField value={aiPrompt} instructions={instructions} disabled={locked || saving}
            error={aiPromptError} onChange={(value) => { dirty.current = true; setAiPrompt(value); }} />
          <CompletionRule checked={allowEmpty} disabled={locked || saving} onChange={(checked) => { dirty.current = true; setAllowEmpty(checked); }} />
        </section>

        {!locked && <SpecSaveButton valid={valid && !aiPromptError} validationMessage={aiPromptError} unchanged={unchanged} saving={saving} onSave={() => void save()} />}
        </SpecSection>

        <section>
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Typography.Title level={5}>时序窗口标注预览</Typography.Title>
            <Select aria-label="选择预览样本" value={selected?.sampleId} placeholder="暂无样本" onChange={setSampleId}
              options={samples.map((sample) => ({ value: sample.sampleId, label: sample.metadata.displayName || sample.sourcePath }))} />
          </Space>
          {selected ? <TimeSeriesWindowEditor key={`${selected.sampleId}:${version?.specVersionId || 'draft'}`} path={`/projects/${project.projectId}/samples/${selected.sampleId}/data`} resultSchemaVersion={version?.templateVersion || '2.0.0'} labels={labels} instructions={instructions} readOnly /> : <Typography.Text type="secondary">导入时序样本后可预览标注界面。</Typography.Text>}
        </section>
      </Space>
    </Card>
  );
}
