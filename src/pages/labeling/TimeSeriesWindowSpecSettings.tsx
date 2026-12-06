import { copySpecificationDraft, sameSpecificationDraft, specificationFromDraft, validSpecificationLabels } from '@/services/specificationDraft';
import {
  Alert,
  Button,
  Checkbox,
  Input,
  Select,
  Space,
  Typography,
} from 'antd';
import { useEffect, useRef, useState } from 'react';
import { operationKey, post } from '@/services/labeling';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import FrozenResultEditor from './FrozenResultEditor';
import { BusinessPresetPicker, SpecSettingsFrame } from './SpecSettingsFrame';
import { LabelDefinitionEditor } from './recordEditing';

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
    setPresetId(undefined);
    setError('');
    dirty.current = false;
  }, [project.projectId, version?.specVersionId]);

  useEffect(() => {
    onGuard(
      () =>
        !dirty.current || window.confirm('标注设置尚未保存，是否放弃并离开？'),
    );
    return () => onGuard(() => true);
  }, [project.projectId, onGuard]);

  const selected =
    samples.find((sample) => sample.sampleId === sampleId) || samples[0];
  const draft = { labels, instructions, completion: { allowEmpty } };
  const valid = validSpecificationLabels(labels);
  const unchanged = !!version && sameSpecificationDraft(draft, {
    labels: version.labels, instructions: version.instructions || '', completion: version.editorConfig?.completion,
  });
  const save = async () => {
    if (locked || saving || !valid || unchanged) return;
    setSaving(true);
    setError('');
    try {
      const saved = await post<NativeSpec>(
        `/projects/${project.projectId}/spec-versions`,
        specificationFromDraft({ taskType: project.taskType, templateId: version?.templateId || project.templateId || 'time-series-window',
          templateVersion: version?.templateVersion || project.templateVersion || '2.0.0' }, draft),
        operationKey(),
      );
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
    <SpecSettingsFrame>
      <Space direction="vertical" size="large" style={{ width: '100%' }}>
        {locked ? (
          <Alert
            type="info"
            showIcon
            message="当前项目只读"
            description="标注规范仅供查看，不能修改。"
          />
        ) : (
          <div>
            <Typography.Text strong>配置本项目的标注规范</Typography.Text>
            <Typography.Paragraph type="secondary">
              保存后生成新的规范版本，已发布任务继续使用原版本。
            </Typography.Paragraph>
            <Space>
              <Typography.Text>正在编辑</Typography.Text>
              <Select
                aria-label="选择要编辑的规范版本"
                style={{ minWidth: 180 }}
                value={version?.specVersionId}
                placeholder="尚未保存规范"
                disabled={!specVersions.length}
                onChange={onVersionChange}
                options={specVersions
                  .filter((item) => item.schemaVersion !== 'label-studio-v1')
                  .map((item) => ({
                    value: item.specVersionId,
                    label: `第 ${item.versionNo} 版`,
                  }))}
              />
            </Space>
          </div>
        )}

        {!locked && (
          <BusinessPresetPicker
            project={project}
            samples={samples}
            templateId="time-series-window"
            templateVersion="2.0.0"
            hasUnsavedChanges={() => dirty.current}
            selectedId={presetId}
            disabled={saving}
            onApply={(preset) => {
              const next = copySpecificationDraft(preset);
              updateLabels([...next.labels]); setInstructions(next.instructions); setAllowEmpty(!!next.completion?.allowEmpty);
              setPresetId(preset.id);
            }}
            onClear={() => {
              updateLabels([]);
              setInstructions('');
            }}
          />
        )}

        {error && <Alert type="error" showIcon message={error} />}
        <LabelDefinitionEditor
          title="窗口标签"
          labels={labels}
          onChange={updateLabels}
          disabled={locked || saving}
        />

        <section>
          <Typography.Title level={5}>标注说明</Typography.Title>
          <Input.TextArea
            aria-label="标注说明"
            value={instructions}
            disabled={locked || saving}
            rows={4}
            onChange={(event) => {
              dirty.current = true;
              setInstructions(event.target.value);
              setPresetId(undefined);
            }}
          />
          <Space direction="vertical" style={{ marginTop: 12 }}>
            <Checkbox checked={allowEmpty} disabled={locked || saving} onChange={(event) => { dirty.current = true; setAllowEmpty(event.target.checked); }}>允许提交无标注结果</Checkbox>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>默认关闭；开启后，可不添加标注而明确标记完成。保存草稿不计为完成，已发布任务继续使用发布时的规则。</Typography.Paragraph>
          </Space>
        </section>

        {!locked && <Button type="primary" disabled={!valid || saving || unchanged} loading={saving} onClick={() => void save()}>保存为新规范版本</Button>}
        {unchanged && <Typography.Text type="secondary">配置内容未变化，无需保存新版本。</Typography.Text>}

        <section>
          <Space style={{ width: '100%', justifyContent: 'space-between' }}>
            <Typography.Title level={5}>时序窗口标注预览</Typography.Title>
            <Select
              aria-label="选择预览样本"
              value={selected?.sampleId}
              placeholder="暂无样本"
              onChange={setSampleId}
              options={samples.map((sample) => ({
                value: sample.sampleId,
                label: sample.metadata.displayName || sample.sourcePath,
              }))}
            />
          </Space>
          {selected ? (
            <FrozenResultEditor key={`${selected.sampleId}:${version?.specVersionId || 'draft'}`}
              spec={specificationFromDraft({ taskType: project.taskType, templateId: 'time-series-window', templateVersion: version?.templateVersion || '2.0.0' }, draft)}
              path={`/projects/${project.projectId}/samples/${selected.sampleId}/data`} readOnly />
          ) : (
            <Typography.Text type="secondary">
              导入时序样本后可预览标注界面。
            </Typography.Text>
          )}
        </section>
      </Space>
    </SpecSettingsFrame>
  );
}
