import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

function setup(taskType, version) {
  const sent = [];
  const r = renderHooks(new URL('./RecordDataSpecSettings.tsx', import.meta.url), {
    project: { projectId: 'new-project', status: 'DRAFT', taskType }, samples: [],
    version, specVersions: version ? [version] : [], onVersionChange() {}, refresh() {}, onGuard() {},
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Input: { TextArea: 'TextArea' },
      Select: 'Select', Space: 'Space', Typography: { Text: 'Text', Title: 'Title' } },
    '@/services/labeling': { operationKey: () => 'key',
      post: async (_path, body) => { sent.push(body); return { specVersionId: 'saved' }; } },
    './BusinessTemplatePicker': { default: 'BusinessTemplatePicker' },
    './LabelDefinitionEditor': { LabelDefinitionEditor: 'LabelEditor' },
    './RecordDataEditor': { default: 'RecordEditor' },
    './AiPromptField': { default: 'AiPromptField', validateAiPrompt: (value) => value.trim() ? '' : '必填' },
    './SpecSettingsUi': { CompletionRule: 'CompletionRule', InlineHeading: 'InlineHeading',
      SpecSaveButton: 'SaveButton', SpecSection: 'SpecSection', specificationVersionNote: '' },
  }, { window: { confirm: () => true } });
  return { r, sent };
}
const types = (r, kind) => r.nodes('LabelEditor').find((node) => node.props.addLabel === `添加${kind}类型`);

for (const taskType of ['STRUCTURED', 'SEMI_STRUCTURED']) {
  const structured = taskType === 'STRUCTURED';
  test(`${taskType} 新规范不预填实体或关系，主动应用模板后可以清空`, () => {
    const { r } = setup(taskType);
    try {
      r.render();
      assert.equal(types(r, '实体').props.labels.length, 0);
      r.render();
      assert.equal(types(r, '实体').props.labels.length, 0);
      if (!structured) assert.equal(types(r, '关系').props.labels.length, 0);
      assert.equal(r.nodes('SaveButton')[0].props.valid, false);
      r.nodes('BusinessTemplatePicker')[0].props.onApply({
        id: 'chosen', labels: [{ id: 'chosen', name: structured ? '设备' : '任职于' }],
        entityLabels: [{ id: 'person', name: '人员' }], instructions: '主动选用的模板',
      }); r.render();
      assert.equal(types(r, '实体').props.labels[0].name, structured ? '设备' : '人员');
      if (!structured) assert.equal(types(r, '关系').props.labels[0].name, '任职于');
      r.nodes('BusinessTemplatePicker')[0].props.onClear(); r.render();
      assert.equal(types(r, '实体').props.labels.length, 0);
      if (!structured) assert.equal(types(r, '关系').props.labels.length, 0);
      assert.equal(r.nodes('SaveButton')[0].props.valid, false);
    } finally { r.dispose(); }
  });

  test(`${taskType} 已保存类型正常恢复，内容未变不能新增版本，空类型不被默认值补回`, () => {
    const entities = [{ id: 'custom-person', name: '维护人员' }];
    const relations = [{ id: 'custom-relation', name: '负责维护' }];
    const version = { specVersionId: 'existing', labels: structured ? entities : relations,
      instructions: '已有说明', editorConfig: { entityLabels: entities } };
    const { r } = setup(taskType, version);
    try {
      r.render(); r.render();
      assert.deepEqual(JSON.parse(JSON.stringify(types(r, '实体').props.labels)), entities);
      if (!structured) assert.deepEqual(JSON.parse(JSON.stringify(types(r, '关系').props.labels)), relations);
      assert.equal(r.nodes('SaveButton')[0].props.unchanged, true);
      r.props.version = { ...version, specVersionId: 'empty', labels: [], editorConfig: { entityLabels: [] } };
      r.render(); r.render();
      assert.equal(types(r, '实体').props.labels.length, 0);
      if (!structured) assert.equal(types(r, '关系').props.labels.length, 0);
      assert.equal(r.nodes('SaveButton')[0].props.valid, false);
    } finally { r.dispose(); }
  });

  test(`${taskType} 手动填写后只保存用户输入的类型，刷新恢复且不产生额外默认类型`, async () => {
    const { r, sent } = setup(taskType);
    try {
      r.render(); r.render();
      types(r, '实体').props.onChange([{ id: 'user-entity', name: ' 人员 ' }]); r.render();
      if (!structured) {
        assert.equal(r.nodes('SaveButton')[0].props.valid, false);
        types(r, '关系').props.onChange([{ id: 'user-relation', name: ' 任职于 ' }]); r.render();
      }
      assert.equal(r.nodes('SaveButton')[0].props.valid, false);
      r.nodes('AiPromptField')[0].props.onChange('提取用户配置的实体或关系'); r.render();
      assert.equal(r.nodes('SaveButton')[0].props.valid, true);
      r.nodes('SaveButton')[0].props.onSave(); await flushHooks(); r.render();
      assert.equal(sent.length, 1);
      assert.deepEqual(JSON.parse(JSON.stringify(sent[0].editorConfig.entityLabels)), [{ id: 'user-entity', name: '人员' }]);
      assert.deepEqual(JSON.parse(JSON.stringify(sent[0].labels)), structured
        ? [{ id: 'user-entity', name: '人员' }] : [{ id: 'user-relation', name: '任职于' }]);
      r.props.version = { ...sent[0], specVersionId: 'saved' };
      r.render(); r.render();
      assert.equal(types(r, '实体').props.labels.length, 1);
      if (!structured) assert.equal(types(r, '关系').props.labels.length, 1);
      assert.equal(r.nodes('SaveButton')[0].props.unchanged, true);
    } finally { r.dispose(); }
  });
}

test('旧结构化规范仅保存 labels 时，从原标签恢复实体类型', () => {
  const labels = [{ id: 'old-custom', name: '原有类型' }];
  const { r } = setup('STRUCTURED', { specVersionId: 'old', labels, editorConfig: {} });
  try {
    r.render(); r.render();
    assert.deepEqual(JSON.parse(JSON.stringify(types(r, '实体').props.labels)), labels);
    assert.equal(r.nodes('SaveButton')[0].props.unchanged, true);
  } finally { r.dispose(); }
});
