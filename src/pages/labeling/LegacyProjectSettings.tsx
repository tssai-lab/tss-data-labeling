import { specVersionName } from './presentation';
import { Alert, Button, Card, Input, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import AiPromptField, { validateAiPrompt } from './AiPromptField';
import { LabelDefinitionEditor } from './LabelDefinitionEditor';
import { CompletionRule, InlineHeading, SpecSaveButton, SpecSection, specificationVersionNote } from './SpecSettingsUi';
import { operationKey, post, type Label } from '@/services/labeling';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import { legacyProjectSpecRequest } from '@/services/projectCompatibility.mjs';
import ProjectSampleEditor from './ProjectSampleEditor';
import BusinessTemplatePicker from './BusinessTemplatePicker';
import styles from './annotationWorkspace.less';

export default function LegacyProjectSettings({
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
  const [presetId, setPresetId] = useState<string>();
  const [sampleId, setSampleId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const savingLock = useRef(false);
  const locked = !['DRAFT', 'OPEN'].includes(project.status);

  useEffect(() => {
    setLabels((version?.labels || []).map((label) => ({ ...label })));
    setInstructions(version?.instructions || '');
    setAiPrompt(version?.editorConfig?.aiPrompt || '');
    setAllowEmpty(!!version?.editorConfig?.completion?.allowEmpty);
    setPresetId(undefined);
    setError('');
    dirty.current = false;
  }, [project.projectId, version?.specVersionId]);
  useEffect(() => {
    onGuard(
      () =>
        !savingLock.current &&
        (!dirty.current ||
          window.confirm('标注设置尚未保存，是否放弃并离开？')),
    );
    const warn = (event: BeforeUnloadEvent): void => {
      if (dirty.current || savingLock.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      onGuard(() => true);
    };
  }, [project.projectId]);
  const valid =
    labels.length > 0 &&
    labels.every((label) => label.name.trim()) &&
    new Set(labels.map((label) => label.name.trim())).size === labels.length;
  const usesAiPrompt = project.taskType === 'IMAGE_CLASSIFICATION';
  const aiPromptError = usesAiPrompt ? validateAiPrompt(aiPrompt) : '';
  const unchanged = !!version &&
    allowEmpty === !!version.editorConfig?.completion?.allowEmpty &&
    instructions === (version.instructions || '') &&
    aiPrompt.trim() === (version.editorConfig?.aiPrompt || '').trim() &&
    JSON.stringify(labels.map(({ id, name }) => ({ id, name: name.trim() }))) ===
      JSON.stringify(version.labels.map(({ id, name }) => ({ id, name: name.trim() })));
  async function save(): Promise<void> {
    if (locked || !valid || !!aiPromptError || unchanged || savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await post<NativeSpec>(
        `/projects/${project.projectId}/spec-versions`,
        {
          ...legacyProjectSpecRequest(version, project.taskType, labels, instructions),
          editorConfig: {
            ...version?.editorConfig,
            ...(usesAiPrompt ? { aiPrompt: aiPrompt.trim() } : {}),
            completion: { ...version?.editorConfig?.completion, allowEmpty },
          },
        },
        operationKey(),
      );
      dirty.current = false;
      refresh(saved.specVersionId);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '保存失败');
    } finally {
      savingLock.current = false;
      setSaving(false);
    }
  }
  const selectedSample =
    samples.find((sample) => sample.sampleId === sampleId) || samples[0];
  const previewVersion: NativeSpec | undefined = version
    ? { ...version, labels, instructions }
    : ['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(project.taskType) &&
        valid
      ? {
          taskType: project.taskType,
          schemaVersion:
            project.taskType === 'IMAGE_MULTILABEL'
              ? 'image-multilabel-v1'
              : 'image-classification-v1',
          templateId: project.templateId,
          templateVersion: project.templateVersion,
          specVersionId: `preview:${project.projectId}`,
          versionNo: 0,
          labels,
          instructions,
          editorConfig: {
            labelConfig: '',
            templateId: project.templateId || 'image-classification',
            templateVersion: project.templateVersion || '1.0.0',
          },
        }
      : undefined;
  return (
    <Card title="标注设置" className={styles.specSettings}>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <SpecSection>
          <InlineHeading title="配置标注规范" description={specificationVersionNote} />
          <Select
            aria-label="选择要编辑的规范版本"
            value={version?.specVersionId}
            placeholder="尚未保存规范"
            onChange={onVersionChange}
            options={specVersions.map((spec) => ({
              value: spec.specVersionId,
              label: specVersionName(spec.versionNo),
            }))}
          />
        </SpecSection>
        {error && <Alert type="error" showIcon message={error} />}
        <BusinessTemplatePicker
          project={project} samples={samples}
          templateId={version?.templateId || project.templateId || (project.taskType === 'IMAGE_MULTILABEL' ? 'image-multilabel' : 'image-classification')}
          templateVersion={version?.templateVersion || project.templateVersion || '1.0.0'}
          selectedId={presetId} disabled={locked || saving}
          hasUnsavedChanges={() => dirty.current}
          onApply={(preset) => {
            setPresetId(preset.id);
            setLabels(preset.labels.map((label) => ({ ...label })));
            setInstructions(preset.instructions);
            setAllowEmpty(!!preset.completion?.allowEmpty);
            dirty.current = true;
          }}
          onClear={() => {
            setPresetId(undefined); setLabels([]); setInstructions(''); setAllowEmpty(false);
            dirty.current = true;
          }}
        />
        <SpecSection>
          <InlineHeading title="保存新规范" description="修改标签和标注说明后，保存为新的规范版本。" hover />
          <div className={styles.specField}>
            <LabelDefinitionEditor title="标签设置" labels={labels} disabled={locked || saving}
              createId={() => `label_${operationKey()}`}
              onChange={(next) => { dirty.current = true; setPresetId(undefined); setLabels(next); }} />
          </div>
        <div className={styles.specField}>
          <Typography.Title level={5}>标注说明</Typography.Title>
          <Input.TextArea
            aria-label="标注说明"
            value={instructions}
            rows={4}
            disabled={locked || saving}
            onChange={(event) => {
              dirty.current = true;
              setPresetId(undefined);
              setInstructions(event.target.value);
            }}
          />
          {usesAiPrompt && <AiPromptField value={aiPrompt} instructions={instructions} disabled={locked || saving}
            error={aiPromptError} onChange={(value) => { dirty.current = true; setAiPrompt(value); }} />}
          <CompletionRule checked={allowEmpty} disabled={locked || saving} onChange={(checked) => {
            dirty.current = true; setAllowEmpty(checked);
          }} />
        </div>
        <SpecSaveButton locked={locked} valid={valid && !aiPromptError} validationMessage={aiPromptError} unchanged={unchanged} saving={saving} onSave={() => void save()} />
        </SpecSection>
        <section className={styles.specEditorSection}>
          <div className={styles.specSectionHeader}>
            <Typography.Text strong>标注界面预览</Typography.Text>
            <Select
              aria-label="选择预览样本"
              value={selectedSample?.sampleId}
              placeholder="暂无样本"
              onChange={setSampleId}
              options={samples.map((sample) => ({
                value: sample.sampleId,
                label: sample.metadata.displayName || sample.sourcePath,
              }))}
            />
          </div>
          {previewVersion && selectedSample ? (
            <ProjectSampleEditor
              project={project}
              version={previewVersion}
              sampleId={selectedSample.sampleId}
            />
          ) : (
            <Typography.Text type="secondary">
              {!selectedSample
                ? '导入样本后可预览标注界面。'
                : '添加有效标签后即可实时预览，无需先保存规范。'}
            </Typography.Text>
          )}
        </section>
      </Space>
    </Card>
  );
}
