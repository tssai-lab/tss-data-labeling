import {
  Alert,
  Button,
  Card,
  Checkbox,
  Input,
  Modal,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { useEffect, useState } from 'react';
import {
  businessTemplates,
  type BusinessPreset,
} from '@/services/businessTemplates';
import { describeLabelingError } from '@/services/labeling';
import { tasks } from '@/services/labelingTasks';
import { resolveTaskTemplate } from '@/services/labelingTemplates.mjs';
import type {
  NativeProject,
  NativeSample,
  NativeSpec,
} from '@/services/nativeLabeling';
import ProjectSampleEditor from './ProjectSampleEditor';
import { LabelDefinitionEditor } from './recordEditing';

export default function BusinessTemplatePicker({
  project,
  samples,
  templateId,
  templateVersion,
  selectedId,
  disabled,
  onApply,
  onClear,
}: {
  project: NativeProject;
  samples: NativeSample[];
  templateId: string;
  templateVersion: string;
  selectedId?: string;
  disabled?: boolean;
  onApply: (value: BusinessPreset) => void;
  onClear: () => void;
}) {
  const [presets, setPresets] = useState<BusinessPreset[]>([]),
    [admin, setAdmin] = useState(false);
  const [editing, setEditing] = useState<BusinessPreset>(),
    [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [reload, setReload] = useState(0);
  const [sampleId, setSampleId] = useState(''),
    [trial, setTrial] = useState<any>();
  useEffect(() => {
    const abort = new AbortController();
    setError('');
    setPresets([]);
    void (async () => {
      const me = await tasks.me(abort.signal);
      setAdmin(me.labelingAdmin);
      const data = await businessTemplates.list(
        project.taskType,
        me.labelingAdmin,
        abort.signal,
      );
      if (!abort.signal.aborted)
        setPresets(data.map((row) => ({ ...row, ...row.configuration })));
    })().catch((reason) => {
      if (!abort.signal.aborted) setError(describeLabelingError(reason));
    });
    return () => abort.abort();
  }, [project.taskType, reload]);
  const open = (preset: BusinessPreset, copy: boolean) => {
    setEditing(
      structuredClone({
        ...preset,
        name: copy ? `${preset.name}（副本）` : preset.name,
      }),
    );
    setCreate(copy);
    setError('');
    setTrial(undefined);
    setSampleId(samples[0]?.sampleId || '');
  };
  const modify = (patch: Partial<BusinessPreset>) => {
    setEditing((old) => (old ? { ...old, ...patch } : old));
    setTrial(undefined);
  };
  const save = async () => {
    if (!editing || busy) return;
    setBusy(true);
    setError('');
    try {
      await businessTemplates.save(editing, create);
      setEditing(undefined);
      setReload((v) => v + 1);
    } catch (reason) {
      setError(describeLabelingError(reason));
    } finally {
      setBusy(false);
    }
  };
  const selected = samples.find((sample) => sample.sampleId === sampleId);
  const preview = editing
    ? ({
        ...resolveTaskTemplate({
          taskType: editing.taskType,
          templateId: editing.templateId,
          templateVersion: editing.templateVersion,
        }),
        schemaVersion: resolveTaskTemplate({
          templateId: editing.templateId,
          templateVersion: editing.templateVersion,
        }).resultFormat,
        specVersionId: `template-preview-${editing.id}`,
        versionNo: editing.revision,
        labels: editing.labels,
        instructions: editing.instructions,
        templateId: editing.templateId,
        templateVersion: editing.templateVersion,
        editorConfig: {
          configVersion: 1,
          entityLabels: editing.entityLabels || editing.labels,
          completion: editing.completion || { allowEmpty: false },
        },
      } as NativeSpec)
    : undefined;
  return (
    <section>
      <Typography.Title level={5}>业务模板</Typography.Title>
      <Typography.Paragraph type="secondary">
        共享模板由管理员维护。应用后可继续修改项目规范，已有任务保持原规范。
      </Typography.Paragraph>
      {error && !editing && <Alert type="error" showIcon message={error} />}
      <Space wrap align="start">
        {presets
          .filter((p) => p.templateId === templateId)
          .map((preset) => (
            <Card
              key={preset.id}
              size="small"
              title={preset.name}
              style={{ width: 320, maxWidth: '100%' }}
            >
              {!preset.enabled && <Tag>已停用</Tag>}
              <Typography.Paragraph
                ellipsis={{ rows: 3, expandable: true, symbol: '查看规范' }}
              >
                {preset.instructions}
              </Typography.Paragraph>
              <Space wrap style={{ marginBottom: 12 }}>
                {preset.labels.map((label) => (
                  <Tag key={label.id}>{label.name}</Tag>
                ))}
              </Space>
              <Space wrap>
                <Button
                  disabled={disabled || !preset.enabled}
                  aria-pressed={selectedId === preset.id}
                  onClick={() => onApply(structuredClone(preset))}
                >
                  {selectedId === preset.id ? '已应用' : '使用此模板'}
                </Button>
                {admin && (
                  <>
                    <Button
                      disabled={disabled}
                      onClick={() => open(preset, false)}
                    >
                      编辑模板
                    </Button>
                    <Button
                      disabled={disabled}
                      onClick={() => open(preset, true)}
                    >
                      复制
                    </Button>
                  </>
                )}
              </Space>
            </Card>
          ))}
      </Space>
      <Space wrap style={{ display: 'flex', marginTop: 16 }}>
        {admin && (
          <Button
            disabled={disabled}
            onClick={() =>
              open(
                {
                  id: 'new',
                  name: '新业务模板',
                  taskType: project.taskType,
                  templateId,
                  templateVersion,
                  labels: [],
                  entityLabels: [],
                  instructions: '',
                  completion: { allowEmpty: false },
                  enabled: true,
                  revision: 0,
                },
                true,
              )
            }
          >
            新增共享模板
          </Button>
        )}
        <Button disabled={disabled} onClick={onClear}>
          清空预设
        </Button>
      </Space>
      <Modal
        open={!!editing}
        title={create ? '新增共享业务模板' : '编辑共享业务模板'}
        width={1000}
        confirmLoading={busy}
        closable={!busy}
        maskClosable={false}
        onCancel={() => {
          if (!busy) setEditing(undefined);
        }}
        onOk={() => void save()}
        okText="保存共享模板"
        cancelButtonProps={{ disabled: busy }}
        destroyOnHidden
      >
        {editing && (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {error && <Alert type="error" showIcon message={error} />}
            <Input
              aria-label="模板名称"
              value={editing.name}
              maxLength={160}
              disabled={busy}
              onChange={(e) => modify({ name: e.target.value })}
            />
            <Checkbox
              checked={editing.enabled}
              disabled={busy}
              onChange={(e) => modify({ enabled: e.target.checked })}
            >
              启用模板
            </Checkbox>
            {editing.templateId === 'semi-structured-relation-annotation' && (
              <LabelDefinitionEditor
                title="实体类型"
                labels={editing.entityLabels || []}
                disabled={busy}
                onChange={(value) => modify({ entityLabels: value })}
              />
            )}
            {editing.templateId === 'structured-entity-extraction' && (
              <LabelDefinitionEditor
                title="实体类型"
                labels={editing.entityLabels || []}
                disabled={busy}
                onChange={(value) => modify({ entityLabels: value })}
              />
            )}
            <LabelDefinitionEditor
              title={
                project.taskType === 'SEMI_STRUCTURED' ? '关系类型' : '标签定义'
              }
              labels={editing.labels}
              disabled={busy}
              onChange={(value) => modify({ labels: value })}
            />
            <Typography.Text strong>标注说明与关系方向</Typography.Text>
            <Input.TextArea
              aria-label="模板标注说明"
              value={editing.instructions}
              maxLength={20000}
              rows={5}
              disabled={busy}
              onChange={(e) => modify({ instructions: e.target.value })}
            />
            {['STRUCTURED', 'SEMI_STRUCTURED', 'TIME_SERIES', 'IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(
              project.taskType,
            ) && (
              <Checkbox
                checked={!!editing.completion?.allowEmpty}
                disabled={busy}
                onChange={(e) =>
                  modify({ completion: { allowEmpty: e.target.checked } })
                }
              >
                允许提交无标注结果
              </Checkbox>
            )}
            <Typography.Title level={5}>试标预览</Typography.Title>
            <Select
              aria-label="模板预览样本"
              style={{ width: '100%' }}
              value={sampleId || undefined}
              onChange={(value) => {
                setSampleId(value);
                setTrial(undefined);
              }}
              options={samples.map((sample) => ({
                value: sample.sampleId,
                label: sample.metadata.displayName || sample.sourcePath,
              }))}
            />
            {selected && preview ? (
              <ProjectSampleEditor
                key={JSON.stringify([sampleId, editing])}
                project={project}
                version={preview}
                sampleId={sampleId}
                result={trial}
                onSave={async (value) => setTrial(value)}
              />
            ) : (
              <Alert type="info" message="导入样本后可试标预览" />
            )}
            <Typography.Text type="secondary">
              试标结果仅用于预览。保存模板不会自动修改任何项目规范。
            </Typography.Text>
          </Space>
        )}
      </Modal>
    </section>
  );
}
