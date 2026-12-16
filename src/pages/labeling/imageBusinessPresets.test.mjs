import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('business presets prefill editable specs without changing the selected image plugin', async () => {
  for (const [taskType, presetId, expectedNames] of [
    ['IMAGE_CLASSIFICATION', 'bearing-quality', ['合格', '不合格']],
    ['IMAGE_CLASSIFICATION', 'helmet-use', ['已佩戴', '未佩戴', '无法判断']],
  ]) {
    const calls = [];
    const Input = Object.assign(() => {}, { TextArea: 'TextArea' });
    const Typography = { Title: 'Title', Text: 'Text', Paragraph: 'Paragraph' };
    const runtime = renderHooks(
      new URL('./LegacyProjectSettings.tsx', import.meta.url),
      {
        project: { projectId: 'project', taskType, status: 'DRAFT' },
        samples: [], specVersions: [], onVersionChange() {},
        refresh() {}, onGuard() {},
      },
      {
        antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Input, Select: 'Select', Space: 'Space', Typography },
        '@/services/labeling': { operationKey: () => 'key', post: async (path, body) => { calls.push({ path, body }); return { specVersionId: 'spec' }; } },
        '@/utils/formatDateTime': { formatDisplayDateTime: (value) => value },
        './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
      './BusinessTemplatePicker': { default: 'BusinessTemplatePicker' },
      './LabelDefinitionEditor': { LabelDefinitionEditor: 'LabelDefinitionEditor' },
      './SpecSettingsUi': { SpecSaveButton: 'SpecSaveButton', CompletionRule: 'CompletionRule',
        SpecSection: 'SpecSection', InlineHeading: 'InlineHeading', specificationVersionNote: '' },

        './AiPromptField': { default: 'AiPromptField', validateAiPrompt: (value) => value.trim() ? '' : '必填' },
        './annotationWorkspace.less': { default: {} },
      },
      { window: { addEventListener() {}, removeEventListener() {} } },
    );
    runtime.render(); runtime.render();
    const picker = runtime.nodes('BusinessTemplatePicker')[0];
    assert.equal(picker.props.templateId, 'image-classification');
    picker.props.onApply({ id: presetId, labels: expectedNames.map((name, index) => ({ id: String(index), name })),
      instructions: '检查图片并选择标签' });
    runtime.render();
    assert.deepEqual(Array.from(runtime.nodes('LabelDefinitionEditor')[0].props.labels, (label) => label.name), expectedNames);
    assert.match(runtime.nodes('TextArea')[0].props.value, /检查|判断/);
    assert.equal(calls.length, 0);
    assert.equal(runtime.nodes('AiPromptField').length, 0);
    runtime.nodes('SpecSaveButton')[0].props.onSave();
    await flushHooks();
    assert.equal(calls[0].body.taskType, taskType);
    assert.deepEqual(Array.from(calls[0].body.labels, (label) => label.name), expectedNames);
    assert.ok(calls[0].body.instructions);
    assert.equal(Object.hasOwn(calls[0].body.editorConfig, 'aiPrompt'), false);
    runtime.dispose();
  }
});
