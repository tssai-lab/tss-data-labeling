import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) =>
  typeof child === 'object' ? text(child) : child).join('');

for (const [taskType, component] of [
  ['IMAGE_CLASSIFICATION', 'LegacyProjectSettings'],
  ['TIME_SERIES', 'TimeSeriesWindowSpecSettings'],
  ['STRUCTURED', 'RecordDataSpecSettings'],
  ['SEMI_STRUCTURED', 'RecordDataSpecSettings'],
]) {
  test(`${taskType} saves a specification without exposing an AI prompt field`, async () => {
    const sent = [];
    const version = {
      specVersionId: 'v1', versionNo: 1, labels: [{ id: 'ok', name: '正常' }],
      instructions: '按人工规则标注', editorConfig: { entityLabels: [{ id: 'entity', name: '实体' }] },
    };
    const props = {
      project: { projectId: 'p', status: 'OPEN', taskType },
      samples: [], version, specVersions: [version],
      onVersionChange() {}, refresh() {}, onGuard() {},
    };
    const input = Object.assign(() => {}, { TextArea: 'TextArea' });
    const r = renderHooks(new URL(`./${component}.tsx`, import.meta.url), props, {
      antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Input: input, Select: 'Select', Space: 'Space', Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' } },
      '@/services/labeling': { operationKey: () => 'key', post: async (_path, body) => { sent.push(body); return { specVersionId: 'v2' }; } },
      '@/utils/formatDateTime': { formatDisplayDateTime: (value) => value },
      './ProjectSampleEditor': { default: 'Preview' },
      './TimeSeriesWindowEditor': { default: 'Preview' },
      './RecordDataEditor': { default: 'Preview' },
      './BusinessTemplatePicker': { default: 'BusinessTemplatePicker' },
      './LabelDefinitionEditor': { LabelDefinitionEditor: 'LabelDefinitionEditor' },
      './SpecSettingsUi': { SpecSaveButton: 'SpecSaveButton', CompletionRule: 'CompletionRule',
        SpecSection: 'SpecSection', InlineHeading: 'InlineHeading', specificationVersionNote: '' },

      './AiPromptField': { default: 'AiPromptField', validateAiPrompt: (value) => value.trim() ? '' : '必填' },
      './annotationWorkspace.less': { default: {} },
    }, { window: { addEventListener() {}, removeEventListener() {}, confirm: () => true } });
    const checkbox = () => r.nodes('CompletionRule')[0];
    const save = () => r.nodes('SpecSaveButton')[0];
    const prompt = () => r.nodes('AiPromptField')[0];
    r.render(); r.render();
    assert.equal(checkbox().props.checked, false);
    checkbox().props.onChange(true); r.render();
    assert.equal(prompt(), undefined);
    assert.equal(save().props.valid, true);
    save().props.onSave(); await flushHooks();
    assert.equal(sent[0].editorConfig.completion.allowEmpty, true);
    assert.equal(Object.hasOwn(sent[0].editorConfig, 'aiPrompt'), false);
    assert.equal(sent[0].baseSpecVersionId, 'v1');
    assert.equal(sent[0].instructions, '按人工规则标注');
    props.version = { ...version, specVersionId: 'v2', editorConfig: sent[0].editorConfig };
    r.render(); r.render();
    assert.equal(checkbox().props.checked, true);
    checkbox().props.onChange(false); r.render();
    save().props.onSave(); await flushHooks();
    assert.equal(sent[1].editorConfig.completion.allowEmpty, false);
    r.dispose();
  });
}

for (const [component, mode] of [
  ['TimeSeriesWindowEditor', undefined], ['RecordDataEditor', 'entity'], ['RecordDataEditor', 'relation'],
]) {
  test(`${component} ${mode || 'window'} completes an empty result only when allowed`, async () => {
    const saved = [];
    const props = { path: '/sample', mode, resultSchemaId: 'test-result', allowEmpty: false,
      onSave: async (value, done) => saved.push({ value, done }) };
    const r = renderHooks(new URL(`./${component}.tsx`, import.meta.url), props, {
      antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Empty: 'Empty', Input: { TextArea: 'TextArea' }, Select: 'Select', Space: 'Space', Spin: 'Spin', Tag: 'Tag', Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
      '@/services/labeling': { describeLabelingError: (e) => e.message,
        labelingJson: async () => mode ? { record: { text: '测试记录' } } : { series: { time: [0, 1000], value: [1, 2] } } },
    });
    const complete = () => r.nodes('Button').find((node) => /标[记注]完成并保存/.test(text(node)));
    r.render(); await flushHooks(); r.render();
    assert.equal(complete().props.disabled, true);
    props.allowEmpty = true; r.render();
    assert.equal(complete().props.disabled, false);
    complete().props.onClick(); await flushHooks(); r.render();
    assert.equal(saved.length, 1);
    assert.equal(saved[0].done, true);
    assert.equal((saved[0].value.windows || saved[0].value.entities).length, 0);
    if (mode) assert.equal(saved[0].value.relations.length, 0);
    r.dispose();
  });
}
