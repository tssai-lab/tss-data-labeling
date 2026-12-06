import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScriptModule } from '../../../scripts/qa/load-typescript-module.mjs';
import {
  renderHooks,
  flushHooks,
} from '../../../scripts/qa/render-hook-component.mjs';

test('all record contracts resolve missing editor metadata and reject mismatched versions', () => {
  const { editorBinding } = loadTypeScriptModule(
    new URL('../../services/editorBinding.ts', import.meta.url),
  );
  for (const [templateId, editorKey] of [
    ['structured-range-annotation', 'structured-range-annotation-editor'],
    ['structured-entity-extraction', 'structured-entity-extraction-editor'],
    [
      'semi-structured-relation-annotation',
      'semi-structured-relation-annotation-editor',
    ],
  ]) {
    const spec = { templateId, templateVersion: '1.0.0' };
    assert.equal(editorBinding(spec).binding.editorKey, editorKey);
    assert.ok(
      editorBinding({ ...spec, editorKey: 'time-series-window-editor' }).error,
    );
    assert.ok(editorBinding({ ...spec, templateVersion: '9.0.0' }).error);
  }
});

test('shared template edits are isolated until save and applying makes a project copy', async () => {
  const stored = {
    id: 'template',
    name: 'Shared',
    taskType: 'STRUCTURED',
    templateId: 'structured-range-annotation',
    templateVersion: '1.0.0',
    enabled: true,
    revision: 4,
    configuration: {
      labels: [{ id: 'ok', name: 'Valid' }],
      instructions: 'Check fields',
      completion: { allowEmpty: false },
    },
  };
  const applied = [],
    saved = [];
  const r = renderHooks(
    new URL('./BusinessTemplatePicker.tsx', import.meta.url),
    {
      project: { projectId: 'p', taskType: 'STRUCTURED' },
      samples: [],
      templateId: stored.templateId,
      templateVersion: '1.0.0',
      onApply: (value) => applied.push(value),
      onClear() {},
    },
    {
      antd: {
        Alert: 'Alert',
        Button: 'Button',
        Card: 'Card',
        Checkbox: 'Checkbox',
        Input: { TextArea: 'TextArea' },
        Modal: 'Modal',
        Select: 'Select',
        Space: 'Space',
        Tag: 'Tag',
        Typography: { Title: 'Title', Paragraph: 'Paragraph', Text: 'Text' },
      },
      '@/services/labeling': { describeLabelingError: (e) => e.message },
      '@/services/labelingTasks': {
        tasks: { me: async () => ({ labelingAdmin: true }) },
      },
      '@/services/businessTemplates': {
        businessTemplates: {
          list: async () => [stored],
          save: async (...args) => saved.push(args),
        },
      },
      './ProjectSampleEditor': { default: 'Editor' },
      './recordEditing': { LabelDefinitionEditor: 'Labels' },
    },
    { structuredClone },
  );
  r.render();
  await flushHooks();
  r.render();
  const button = (text) =>
    r.nodes('Button').find((n) => n.props.children.includes(text));
  button('使用此模板').props.onClick();
  applied[0].labels[0].name = 'Project local';
  assert.equal(stored.configuration.labels[0].name, 'Valid');
  button('编辑模板').props.onClick();
  r.render();
  r.nodes('Labels')[0].props.onChange([{ id: 'ok', name: 'Changed shared' }]);
  r.render();
  assert.equal(saved.length, 0);
  assert.equal(stored.configuration.labels[0].name, 'Valid');
  r.nodes('Modal')[0].props.onOk();
  await flushHooks();
  r.render();
  assert.equal(saved[0][0].revision, 4);
  assert.equal(saved[0][0].labels[0].name, 'Changed shared');
  assert.equal(saved[0][1], false);
  r.dispose();
});

test('rework reference carries its kind and cannot add samples outside review scope', () => {
  const { publicationReference } = loadTypeScriptModule(
    new URL('./publicationFlow.ts', import.meta.url),
  );
  const scope = {
    ids: ['a'],
    referenceKind: 'HUMAN_SUBMISSION',
    references: { a: 'submission' },
    specVersionId: 'spec',
  };
  assert.equal(publicationReference(scope, 'a').kind, 'HUMAN_SUBMISSION');
  assert.equal(publicationReference(scope, 'a').id, 'submission');
  assert.throws(() => publicationReference(scope, 'outside'));
  assert.equal(publicationReference(undefined, 'a'), undefined);
});
