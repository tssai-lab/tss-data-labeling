import { copySpecificationDraft, sameSpecificationDraft, specificationFromDraft, validSpecificationLabels } from '@/services/specificationDraft';
import { Alert, Button, Checkbox, Input, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { operationKey, post, type Label } from '@/services/labeling';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import ProjectSampleEditor from './ProjectSampleEditor';
import styles from './annotationWorkspace.less';
import { BusinessPresetPicker, SpecSettingsFrame } from './SpecSettingsFrame';
import { LabelDefinitionEditor } from './recordEditing';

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
  const draft = { labels, instructions, completion: { allowEmpty } };
  const valid = validSpecificationLabels(labels);
  const unchanged = !!version && sameSpecificationDraft(draft, {
    labels: version.labels, instructions: version.instructions || '', completion: version.editorConfig?.completion,
  });
  async function save(): Promise<void> {
    if (locked || !valid || unchanged || savingLock.current) return;
    savingLock.current = true;
    setSaving(true);
    setError('');
    try {
      const saved = await post<NativeSpec>(
        `/projects/${project.projectId}/spec-versions`,
        specificationFromDraft({ taskType: project.taskType,
          templateId: version?.templateId || project.templateId || (project.taskType === 'IMAGE_MULTILABEL' ? 'image-multilabel' : 'image-classification'),
          templateVersion: version?.templateVersion || project.templateVersion || '1.0.0' }, draft, version?.editorConfig),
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
  const previewVersion = valid ? ({
    ...specificationFromDraft({ taskType: project.taskType,
      templateId: version?.templateId || project.templateId || (project.taskType === 'IMAGE_MULTILABEL' ? 'image-multilabel' : 'image-classification'),
      templateVersion: version?.templateVersion || project.templateVersion || '1.0.0' }, draft, version?.editorConfig),
    specVersionId: version?.specVersionId || `preview:${project.projectId}`, versionNo: version?.versionNo || 0,
  } as NativeSpec) : undefined;
  return (
    <SpecSettingsFrame className={styles.specSettings}>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        <div className={styles.specLead}>
          <Typography.Text strong>配置本项目的标注规范</Typography.Text>
          <Typography.Text type="secondary">
            保存后会生成新的规范版本，已发布任务继续使用原版本。
          </Typography.Text>
          <Select
            aria-label="选择要编辑的规范版本"
            value={version?.specVersionId}
            placeholder="尚未保存规范"
            onChange={onVersionChange}
            options={specVersions.map((spec) => ({
              value: spec.specVersionId,
              label: `第 ${spec.versionNo} 版`,
            }))}
          />
        </div>
        {error && <Alert type="error" showIcon message={error} />}
        {!locked && (
          <BusinessPresetPicker
            project={project}
            samples={samples}
            templateId={project.templateId || (project.taskType === 'IMAGE_MULTILABEL' ? 'image-multilabel' : 'image-classification')}
            templateVersion={project.templateVersion || '1.0.0'}
            hasUnsavedChanges={() => dirty.current}
            selectedId={presetId}
            disabled={saving}
            onApply={(preset) => {
              setPresetId(preset.id);
              const next = copySpecificationDraft(preset);
              setLabels([...next.labels]); setInstructions(next.instructions); setAllowEmpty(!!next.completion?.allowEmpty);
              dirty.current = true;
            }}
            onClear={() => {
              setPresetId(undefined);
              setLabels([]);
              setInstructions('');
              dirty.current = true;
            }}
          />
        )}
        <LabelDefinitionEditor
          title="标签设置"
          labels={labels}
          disabled={locked || saving}
          onChange={(next) => {
            dirty.current = true;
            setPresetId(undefined);
            setLabels(next);
          }}
        />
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
          <Checkbox checked={allowEmpty} disabled={locked || saving} onChange={(event) => {
            dirty.current = true;
            setAllowEmpty(event.target.checked);
          }}>允许提交无标注结果</Checkbox>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>默认关闭；开启后，可不添加标注而明确标记完成。保存草稿不计为完成，已发布任务继续使用发布时的规则。</Typography.Paragraph>
        </div>
        <Button
          type="primary"
          disabled={locked || !valid || unchanged}
          loading={saving}
          onClick={() => void save()}
        >
          保存为新规范版本
        </Button>
        {unchanged && <Typography.Text type="secondary">配置内容未变化，无需保存新版本。</Typography.Text>}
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
    </SpecSettingsFrame>
  );
}
