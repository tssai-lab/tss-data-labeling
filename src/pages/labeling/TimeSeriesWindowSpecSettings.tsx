import { specVersionName } from './presentation';
import { Alert, Button, Card, Input, InputNumber, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { LabelDefinitionEditor } from './LabelDefinitionEditor';
import { CompletionRule, InlineHeading, SpecSaveButton, SpecSection, specificationVersionNote } from './SpecSettingsUi';
import { operationKey, post } from '@/services/labeling';
import type { NativeProject, NativeSample, NativeSpec } from '@/services/nativeLabeling';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import BusinessTemplatePicker from './BusinessTemplatePicker';
import { defaultEnergyRules, type EnergyRules } from './EnergyReferencePanel';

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
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [energyRules, setEnergyRules] = useState<EnergyRules>(defaultEnergyRules);
  const templateVersion = version?.templateVersion || project.templateVersion || '1.0.0';
  const [sampleId, setSampleId] = useState('');
  const [presetId, setPresetId] = useState<string>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = useRef(false);
  const locked = !['DRAFT', 'OPEN'].includes(project.status);

  useEffect(() => {
    setLabels((version?.labels || []).map(({ id, name }) => ({ id, name })));
    setInstructions(version?.instructions || '');
    setAllowEmpty(!!version?.editorConfig?.completion?.allowEmpty);
    setEnergyRules({ ...defaultEnergyRules, ...version?.editorConfig?.energyRules });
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

  const unchanged = !!version && instructions === (version.instructions || '') &&
    (Object.keys(defaultEnergyRules).every((key) => energyRules[key as keyof EnergyRules] ===
      (version.editorConfig?.energyRules?.[key as keyof EnergyRules] ?? defaultEnergyRules[key as keyof EnergyRules]))) &&
    allowEmpty === !!version.editorConfig?.completion?.allowEmpty &&
    JSON.stringify(labels.map(({ id, name }) => ({ id, name: name.trim() }))) ===
      JSON.stringify(version.labels.map(({ id, name }) => ({ id, name: name.trim() })));
  const save = async () => {
    if (locked || saving || !valid || unchanged) return;
    setSaving(true);
    setError('');
    try {
      const saved = await post<NativeSpec>(`/projects/${project.projectId}/spec-versions`, {
        taskType: project.taskType,
        baseSpecVersionId: version?.specVersionId,
        templateId: version?.templateId || project.templateId || 'energy-time-series',
        templateVersion,
        schemaVersion: 'energy-time-series-v1',
        labels: labels.map((label) => ({ ...label, name: label.name.trim() })),
        instructions,
        editorConfig: {
          ...version?.editorConfig,
          configVersion: 1,
          completion: { ...version?.editorConfig?.completion, allowEmpty },
          energyRules,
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
          templateId={version?.templateId || project.templateId || 'energy-time-series'}
          templateVersion={templateVersion}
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
          <LabelDefinitionEditor title="站点日能耗标签" labels={labels} disabled={locked || saving}
            createId={() => `label-${operationKey()}`} onChange={updateLabels} />

        <section>
          <Typography.Title level={5}>标注说明</Typography.Title>
          <Input.TextArea aria-label="标注说明" value={instructions} disabled={locked || saving} rows={4}
            onChange={(event) => { dirty.current = true; setInstructions(event.target.value); setPresetId(undefined); }} />
          <CompletionRule checked={allowEmpty} disabled={locked || saving} onChange={(checked) => { dirty.current = true; setAllowEmpty(checked); }} />
          <Card size="small" title="能耗异常参考比例" style={{ marginTop: 12 }}>
            <Typography.Paragraph type="secondary">默认值来自原数据包建议稿。比例只用于辅助判断，保存后随规范版本冻结，最终由需求方核查确认。</Typography.Paragraph>
            <Space wrap>
              {(Object.entries({ lowDailyPercent: '低负荷／日中位数', highDailyPercent: '高负荷／日中位数',
                spikePercent: '尖峰／小时P99', dropPercent: '跌落／小时P5' }) as [keyof EnergyRules, string][]).map(([key, title]) =>
                <label key={key}>{title}（%） <InputNumber aria-label={title} min={0} max={10000} value={energyRules[key]}
                  disabled={locked || saving} onChange={(value) => { if (value === null) return; dirty.current = true; setEnergyRules((current) => ({ ...current, [key]: value })); }} /></label>)}
            </Space>
          </Card>
        </section>

        {!locked && <SpecSaveButton valid={valid} unchanged={unchanged} saving={saving} onSave={() => void save()} />}
        </SpecSection>

        <section>
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Typography.Title level={5}>站点日能耗标注预览</Typography.Title>
            <Select aria-label="选择预览样本" value={selected?.sampleId} placeholder="暂无样本" onChange={setSampleId}
              options={samples.map((sample) => ({ value: sample.sampleId, label: sample.metadata.displayName || sample.sourcePath }))} />
          </Space>
          {selected ? <TimeSeriesWindowEditor key={`${selected.sampleId}:${version?.specVersionId || 'draft'}`} path={`/projects/${project.projectId}/samples/${selected.sampleId}/data`} resultSchemaVersion={templateVersion} labels={labels} instructions={instructions} energyRules={energyRules} readOnly /> : <Typography.Text type="secondary">导入时序样本后可预览标注界面。</Typography.Text>}
        </section>
      </Space>
    </Card>
  );
}
