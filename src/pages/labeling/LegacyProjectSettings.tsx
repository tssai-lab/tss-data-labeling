import { Alert, Button, Card, Checkbox, Input, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { operationKey, post, type Label } from '@/services/labeling';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import { legacyProjectSpecRequest } from '@/services/projectCompatibility.mjs';
import AiPromptField, { validateAiPrompt } from './AiPromptField';
import ProjectSampleEditor from './ProjectSampleEditor';
import { imageBusinessPresets } from './imageBusinessPresets';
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
  const presets = imageBusinessPresets.filter(
    (preset) => preset.taskType === project.taskType,
  );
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
        {!locked && presets.length > 0 && (
          <section className={styles.businessTemplateSection}>
            <div className={styles.businessTemplateHeading}>
              <div>
                <Typography.Text strong>选择业务模板</Typography.Text>
                <Typography.Text type="secondary">
                  先浏览适用场景和预设标签，再决定是否使用；模板内容可继续修改。
                </Typography.Text>
              </div>
              {presetId && <span className={styles.templateApplied}>已应用模板</span>}
            </div>
            <div className={styles.businessTemplateGrid}>
              {presets.map((preset) => {
                const applied = presetId === preset.id;
                return (
                  <Card
                    key={preset.id}
                    size="small"
                    className={`${styles.businessTemplateCard} ${applied ? styles.businessTemplateCardApplied : ''}`}
                  >
                    <div className={styles.businessTemplateCardTop}>
                      <div>
                        <Typography.Text strong>{preset.name}</Typography.Text>
                        <Typography.Text type="secondary">
                          {preset.id === 'bearing-quality'
                            ? '检查轴承表面状态，区分合格与不合格。'
                            : preset.id === 'helmet-use'
                              ? '判断图中人员是否佩戴安全帽，并标记无法判断的情况。'
                              : '为图像选择适用的分类标签。'}
                        </Typography.Text>
                      </div>
                      {applied && <span className={styles.templateApplied}>当前配置</span>}
                    </div>
                    <div className={styles.templateFeatureRow}>
                      <span>{preset.taskType === 'IMAGE_MULTILABEL' ? '整图多标签' : '整图单标签'}</span>
                      <span>图片分类</span>
                    </div>
                    <div className={styles.templateLabelPreview}>
                      {preset.labels.map((label) => <span key={label.id}>{label.name}</span>)}
                      <Typography.Text type="secondary">{preset.labels.length} 个预设标签</Typography.Text>
                    </div>
                    <Button
                      type={applied ? 'default' : 'primary'}
                      block
                      disabled={saving || applied}
                      aria-pressed={applied}
                      onClick={() => {
                        setPresetId(preset.id);
                        setLabels(preset.labels.map((label) => ({ ...label })));
                        setInstructions(preset.instructions);
                        dirty.current = true;
                      }}
                    >
                      {applied ? '已应用' : '使用此模板'}
                    </Button>
                  </Card>
                );
              })}
              <div className={styles.manualTemplateCard}>
                <div className={styles.manualTemplateCopy}>
                  <Typography.Text strong>自行配置</Typography.Text>
                  <Typography.Text type="secondary">
                    不使用业务预设，从空白标签和说明开始设置。
                  </Typography.Text>
                </div>
                <Button
                  type="link"
                  disabled={saving || (!presetId && labels.length === 0 && !instructions)}
                  onClick={() => {
                    setPresetId(undefined);
                    setLabels([]);
                    setInstructions('');
                    dirty.current = true;
                  }}
                >
                  清空预设
                </Button>
              </div>
            </div>
          </section>
        )}
        <div className={styles.specField}>
          <Typography.Title level={5}>标签设置</Typography.Title>
          <Space direction="vertical" style={{ width: '100%' }}>
            {labels.map((label, index) => (
              <Space key={label.id}>
                <Input
                  aria-label={`标签 ${index + 1}`}
                  value={label.name}
                  disabled={locked || saving}
                  onChange={(event) => {
                    dirty.current = true;
                    setPresetId(undefined);
                    setLabels((current) =>
                      current.map((item) =>
                        item.id === label.id
                          ? { ...item, name: event.target.value }
                          : item,
                      ),
                    );
                  }}
                />
                <Button
                  disabled={locked || saving}
                  onClick={() => {
                    dirty.current = true;
                    setPresetId(undefined);
                    setLabels((current) =>
                      current.filter((item) => item.id !== label.id),
                    );
                  }}
                >
                  删除
                </Button>
              </Space>
            ))}
          </Space>
          <Button
            style={{ marginTop: 12 }}
            disabled={locked || saving}
            onClick={() => {
              dirty.current = true;
              setPresetId(undefined);
              setLabels((current) => [
                ...current,
                { id: `label_${operationKey()}`, name: '' },
              ]);
            }}
          >
            添加标签
          </Button>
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
          <Checkbox checked={allowEmpty} disabled={locked || saving} onChange={(event) => {
            dirty.current = true;
            setAllowEmpty(event.target.checked);
          }}>允许提交无标注结果</Checkbox>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>默认关闭；开启后，可不添加标注而明确标记完成。保存草稿不计为完成，已发布任务继续使用发布时的规则。</Typography.Paragraph>
        </div>
        <Button
          type="primary"
          disabled={locked || !valid || !!aiPromptError || unchanged}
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
    </Card>
  );
}
