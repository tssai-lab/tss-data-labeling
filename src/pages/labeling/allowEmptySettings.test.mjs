import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) =>
  typeof child === 'object' ? text(child) : child).join('');

test('the shared AI prompt field copies instructions and confirms replacement', () => {
  const changes = [];
  let confirmed = false;
  const props = { value: '', instructions: '按人工规则标注', disabled: false, error: '',
    onChange: (value) => changes.push(value) };
  const r = renderHooks(new URL('./AiPromptField.tsx', import.meta.url), props, {
    antd: { Input: { TextArea: 'TextArea' }, Button: 'Button', Space: 'Space',
      Typography: { Title: 'Title', Text: 'Text' } },
  }, { window: { confirm: () => confirmed } });
  const copy = () => r.nodes('Button').find((node) => text(node) === '复制标注说明');
  r.render(); copy().props.onClick();
  props.value = '自定义提示词';
  r.render(); copy().props.onClick();
  assert.deepEqual(changes, ['按人工规则标注']);
  confirmed = true; copy().props.onClick();
  assert.deepEqual(changes, ['按人工规则标注', '按人工规则标注']);
});

for (const [taskType, component] of [
  ['IMAGE_CLASSIFICATION', 'LegacyProjectSettings'],
  ['TIME_SERIES', 'TimeSeriesWindowSpecSettings'],
  ['STRUCTURED', 'RecordDataSpecSettings'],
  ['SEMI_STRUCTURED', 'RecordDataSpecSettings'],
]) {
  test(`${taskType} requires and version-saves the AI prompt alongside the completion rule`, async () => {
    const sent = [];
    const version = {
      specVersionId: 'v1', versionNo: 1, labels: [{ id: 'ok', name: '正常' }],
      instructions: '按人工规则标注', editorConfig: {},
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
      './ProjectSampleEditor': { default: 'Preview' },
      './TimeSeriesWindowEditor': { default: 'Preview' },
      './RecordDataEditor': { default: 'Preview' },
      './AiPromptField': { default: 'AiPromptField', validateAiPrompt: (value) => value.trim() ? '' : '必填' },
      './annotationWorkspace.less': { default: {} },
    }, { window: { addEventListener() {}, removeEventListener() {}, confirm: () => true } });
    const checkbox = () => r.nodes('Checkbox').find((node) => text(node) === '允许提交无标注结果');
    const save = () => r.nodes('Button').find((node) => text(node) === '保存为新规范版本');
    const prompt = () => r.nodes('AiPromptField')[0];
    r.render(); r.render();
    assert.equal(checkbox().props.checked, false);
    checkbox().props.onChange({ target: { checked: true } }); r.render();
    assert.equal(prompt().props.value, '');
    assert.equal(save().props.disabled, true);
    prompt().props.onChange('  '); r.render();
    assert.equal(save().props.disabled, true);
    prompt().props.onChange('给模型的完整提示 {{labels}}'); r.render();
    assert.equal(save().props.disabled, false);
    save().props.onClick(); await flushHooks();
    assert.equal(sent[0].editorConfig.completion.allowEmpty, true);
    assert.equal(sent[0].editorConfig.aiPrompt, '给模型的完整提示 {{labels}}');
    assert.equal(sent[0].instructions, '按人工规则标注');
    props.version = { ...version, specVersionId: 'v2', editorConfig: sent[0].editorConfig };
    r.render(); r.render();
    assert.equal(checkbox().props.checked, true);
    assert.equal(prompt().props.value, '给模型的完整提示 {{labels}}');
    checkbox().props.onChange({ target: { checked: false } }); r.render();
    save().props.onClick(); await flushHooks();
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
