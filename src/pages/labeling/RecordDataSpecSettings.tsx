import BusinessTemplatePicker from './BusinessTemplatePicker';
import { Alert, Button, Card, Checkbox, Input, Select, Space, Typography } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { operationKey, post } from '@/services/labeling';
import type { NativeProject, NativeSample, NativeSpec } from '@/services/nativeLabeling';
import RecordDataEditor from './RecordDataEditor';

type Label = { id: string; name: string };
const entityPresets: Label[] = [
  { id: 'person', name: '人物' },
  { id: 'organization', name: '组织' },
  { id: 'location', name: '地点' },
  { id: 'product', name: '产品' },
];
const relationPresets: Label[] = [
  { id: 'works_for', name: '任职于' },
  { id: 'located_in', name: '位于' },
  { id: 'produces', name: '生产' },
  { id: 'related_to', name: '相关' },
];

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
  const [entities, setEntities] = useState<Label[]>(entityPresets);
  const [relations, setRelations] = useState<Label[]>(relationPresets);
  const [instructions, setInstructions] = useState('');
  const [allowEmpty, setAllowEmpty] = useState(false);
  const [sampleId, setSampleId] = useState('');
  const [presetId, setPresetId] = useState<string>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const dirty = useRef(false);
  const locked = !['DRAFT', 'OPEN'].includes(project.status);
  const labels = structured ? entities : relations;
  const setLabels = structured ? setEntities : setRelations;
  const valid = labels.length > 0 && labels.every((label) => label.name.trim()) &&
    new Set(labels.map((label) => label.id)).size === labels.length &&
    new Set(labels.map((label) => label.name.trim())).size === labels.length;

  useEffect(() => {
    const savedEntities = version?.editorConfig?.entityLabels || [];
    setEntities(savedEntities.length ? savedEntities.map(({ id, name }) => ({ id, name })) : entityPresets.map((label) => ({ ...label })));
    setRelations(Array.isArray(version?.labels)
      ? version.labels.map(({ id, name }) => ({ id, name }))
      : relationPresets.map((label) => ({ ...label })));
    setInstructions(version?.instructions || '');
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
  const unchanged = !!version && instructions === (version.instructions || '') &&
    allowEmpty === !!version.editorConfig?.completion?.allowEmpty &&
    JSON.stringify(normalizedLabels(labels)) === JSON.stringify(normalizedLabels(version.labels)) &&
    JSON.stringify(normalizedLabels(entities)) ===
      JSON.stringify(normalizedLabels(version.editorConfig?.entityLabels || entityPresets));
  const save = async () => {
    if (locked || saving || !valid || unchanged) return;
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
          configVersion: 1,
          entityLabels: entities.map((label) => ({ ...label, name: label.name.trim() })),
          validation: { schema: {}, fieldMapping: {}, blockOnErrors: false },
          completion: { allowEmpty },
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
          <section>
            <Typography.Text strong>配置本项目的标注规范</Typography.Text>
            <Typography.Paragraph type="secondary">保存后生成新的规范版本，已发布任务继续使用原版本。此编辑器和结果格式由平台插件提供，不使用 XML 配置。</Typography.Paragraph>
            <Space>
              <Typography.Text>正在编辑</Typography.Text>
              <Select aria-label="选择要编辑的规范版本" style={{ minWidth: 180 }} value={version?.specVersionId} placeholder="尚未保存规范" disabled={!specVersions.length} onChange={onVersionChange}
                options={specVersions.filter((item) => item.schemaVersion === resultFormat).map((item) => ({ value: item.specVersionId, label: `第 ${item.versionNo} 版` }))} />
            </Space>
          </section>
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
        <Card size="small" title={structured ? '实体类型' : '实体类型（关系端点可使用实体或字段）'}>
          <Space direction="vertical" style={{ width: '100%' }}>
            {entities.map((label, index) => <Space key={label.id}>
              <Input aria-label={`实体类型 ${index + 1}`} value={label.name} disabled={locked || saving} onChange={(event) => {
                dirty.current = true;
                setEntities((current) => current.map((item) => item.id === label.id ? { ...item, name: event.target.value } : item));
              }} />
              <Button disabled={locked || saving} onClick={() => { dirty.current = true; setEntities((current) => current.filter((item) => item.id !== label.id)); }}>删除</Button>
            </Space>)}
            <Button disabled={locked || saving} onClick={() => { dirty.current = true; setEntities((current) => [...current, { id: `entity-${operationKey()}`, name: '' }]); }}>添加实体类型</Button>
          </Space>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
            {structured ? '标注员在记录文本中选中片段并指定人物、组织、地点、产品等实体类型。' : '关系端点可以直接使用字段，也可以先标记实体再使用实体作为关系端点。'}
          </Typography.Paragraph>
        </Card>
        {!structured && <Card size="small" title="关系类型">
          <Space direction="vertical" style={{ width: '100%' }}>
            {relations.map((label, index) => <Space key={label.id}>
              <Input aria-label={`关系类型 ${index + 1}`} value={label.name} disabled={locked || saving} onChange={(event) => {
                dirty.current = true;
                setRelations((current) => current.map((item) => item.id === label.id ? { ...item, name: event.target.value } : item));
              }} />
              <Button disabled={locked || saving} onClick={() => { dirty.current = true; setRelations((current) => current.filter((item) => item.id !== label.id)); }}>删除</Button>
            </Space>)}
            <Button disabled={locked || saving} onClick={() => { dirty.current = true; setRelations((current) => [...current, { id: `relation-${operationKey()}`, name: '' }]); }}>添加关系类型</Button>
          </Space>
        </Card>}
        <Card size="small" title="标注说明">
          <Input.TextArea aria-label="标注说明" value={instructions} disabled={locked || saving} rows={4} onChange={(event) => { dirty.current = true; setInstructions(event.target.value); }} />
          <Checkbox style={{ marginTop: 12 }} checked={allowEmpty} disabled={locked || saving} onChange={(event) => { dirty.current = true; setAllowEmpty(event.target.checked); }}>允许提交无标注结果</Checkbox>
          <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>默认关闭；开启后，可不添加标注而明确标记完成。保存草稿不计为完成，已发布任务继续使用发布时的规则。</Typography.Paragraph>
        </Card>
        {!locked && <Button type="primary" disabled={!valid || saving || unchanged || (!structured && (!entities.length || entities.some((item) => !item.name.trim())))} loading={saving} onClick={() => void save()}>保存为新规范版本</Button>}
        {unchanged && <Typography.Text type="secondary">配置内容未变化，无需保存新版本。</Typography.Text>}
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
