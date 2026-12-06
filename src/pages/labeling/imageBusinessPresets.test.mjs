import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScriptModule } from '../../../scripts/qa/load-typescript-module.mjs';
import {
  flushHooks,
  renderHooks,
} from '../../../scripts/qa/render-hook-component.mjs';

test('business presets prefill editable specs without changing the selected image plugin', async () => {
  for (const [taskType, presetId, expectedNames, presetIndex] of [
    ['IMAGE_CLASSIFICATION', 'bearing-quality', ['合格', '不合格'], 0],
    ['IMAGE_CLASSIFICATION', 'helmet-use', ['已佩戴', '未佩戴', '无法判断'], 1],
  ]) {
    const calls = [];
    const Input = Object.assign(() => {}, { TextArea: 'TextArea' });
    const Typography = { Title: 'Title', Text: 'Text', Paragraph: 'Paragraph' };
    const runtime = renderHooks(
      new URL('./LegacyProjectSettings.tsx', import.meta.url),
      {
        project: { projectId: 'project', taskType, status: 'DRAFT' },
        samples: [],
        specVersions: [],
        onVersionChange() {},
        refresh() {},
        onGuard() {},
      },
      {
        antd: {
          Alert: 'Alert',
          Button: 'Button',
          Card: 'Card',
          Input,
          Select: 'Select',
          Space: 'Space',
          Typography,
        },
        '@/services/labeling': {
          operationKey: () => 'key',
          post: async (path, body) => {
            calls.push({ path, body });
            return { specVersionId: 'spec' };
          },
        },
        './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
        './annotationWorkspace.less': { default: {} },
        './SpecSettingsFrame': {
          SpecSettingsFrame: 'SpecSettingsFrame',
          BusinessPresetPicker: 'BusinessPresetPicker',
        },
        './recordEditing': { LabelDefinitionEditor: 'LabelDefinitionEditor' },
      },
      { window: { addEventListener() {}, removeEventListener() {} } },
    );
    runtime.render();
    runtime.render();
    const picker = runtime.nodes('BusinessPresetPicker')[0];
    const preset = loadTypeScriptModule(
      new URL('./imageBusinessPresets.ts', import.meta.url),
    ).imageBusinessPresets[presetIndex];
    assert.equal(picker.props.project.taskType, taskType);
    assert.ok(preset);
    assert.equal(preset.id, presetId);
    picker.props.onApply(preset);
    runtime.render();
    assert.deepEqual(
      Array.from(
        runtime.nodes('LabelDefinitionEditor')[0].props.labels,
        (label) => label.name,
      ),
      expectedNames,
    );
    assert.match(runtime.nodes('TextArea')[0].props.value, /检查|判断/);
    assert.equal(calls.length, 0);
    runtime
      .nodes('Button')
      .find((node) => node.props.children.includes('保存为新规范版本'))
      .props.onClick();
    await flushHooks();
    assert.equal(calls[0].body.taskType, taskType);
    assert.deepEqual(
      Array.from(calls[0].body.labels, (label) => label.name),
      expectedNames,
    );
    assert.ok(calls[0].body.instructions);
    runtime.dispose();
  }
});
