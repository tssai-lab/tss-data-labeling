import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertClassificationWork,
  resolveTaskTemplate,
  taskTemplates,
} from './labelingTemplates.mjs';

test('legacy classification remains compatible; unknown versions and bindings never fall through to image editor', () => {
  assert.equal(
    resolveTaskTemplate({ taskType: 'IMAGE_CLASSIFICATION' }).resultFormat,
    'image-classification-v1',
  );
  for (const binding of [
    { taskType: 'TIMESERIES_ANNOTATION' },
    { templateId: 'energy-station-day', templateVersion: '1.0.0' },
    { templateId: 'image-classification', templateVersion: '9.0.0' },
    { editorKey: 'https://evil.invalid/plugin.js' },
    { resultFormat: 'annotation-record-v1' },
  ])
    assert.throws(() => resolveTaskTemplate(binding));
  const window = resolveTaskTemplate({
    templateId: 'time-series-window',
    templateVersion: '2.0.0',
  });
  assert.equal(window.editorKey, 'time-series-window-editor');
  assert.equal(window.resultFormat, 'time-series-window-v2');
  assert.equal(window.resultSchemaId, 'time-series-window-result@2.0.0');
  assert.equal(
    resolveTaskTemplate({
      inputSchemaId: 'image-classification-input@1.0.0',
      resultSchemaId: 'image-classification-result@1.0.0',
    }).id,
    'image-classification',
  );
  assert.ok(Object.isFrozen(taskTemplates));
});
test('assignment and individual sample metadata are checked before draft or image access', () => {
  assert.equal(
    assertClassificationWork({
      specification: {},
      items: [{ resultFormat: 'image-classification-v1' }],
    }).id,
    'image-classification',
  );
  assert.throws(() =>
    assertClassificationWork({
      specification: {},
      items: [{ templateId: 'image-classification', templateVersion: '2.0.0' }],
    }),
  );
  assert.throws(() =>
    assertClassificationWork({
      specification: {},
      taskType: 'TIMESERIES_ANNOTATION',
    }),
  );
  assert.throws(() =>
    assertClassificationWork({
      specification: {},
      items: [{ inputFormat: 'energy-station-day-input-v1' }],
    }),
  );
});

test('plugin registration rejects duplicate IDs and keeps versions isolated', async () => {
  const { createTaskPluginRegistry, taskTemplates } = await import(
    './labelingTemplates.mjs'
  );
  const image = taskTemplates.find(
    (template) => template.id === 'image-classification',
  );
  assert.throws(() => createTaskPluginRegistry([image, image]));
  assert.throws(() => createTaskPluginRegistry([{ ...image, editorKey: '' }]));
  const registry = createTaskPluginRegistry([
    image,
    { ...image, version: '2.0.0' },
  ]);
  assert.equal(
    registry.resolve({ templateId: image.id, templateVersion: '1.0.0' })
      .version,
    '1.0.0',
  );
  assert.throws(() =>
    registry.resolve({ templateId: image.id, templateVersion: '3.0.0' }),
  );
});

test('server availability and installed frontend versions jointly control selectable plugins', async () => {
  const { availableTaskPlugins } = await import('./labelingTemplates.mjs');
  const capabilities = {
    importer: true,
    inputReader: true,
    resultValidator: true,
    completion: true,
    exporter: true,
  };
  const registered = {
    templateId: 'time-series-window',
    templateVersion: '2.0.0',
    taskType: 'TIME_SERIES',
    editorKey: 'time-series-window-editor',
    enabled: true,
    capabilities,
  };
  assert.equal(availableTaskPlugins([registered])[0].enabled, true);
  assert.equal(
    availableTaskPlugins([
      { ...registered, capabilities: { ...capabilities, importer: false } },
    ])[0].enabled,
    false,
  );
  assert.equal(
    availableTaskPlugins([{ ...registered, enabled: false }])[0].enabled,
    false,
  );
  assert.equal(
    availableTaskPlugins([{ ...registered, templateVersion: '1.0.0' }])[0]
      .installed,
    false,
  );
  assert.equal(
    availableTaskPlugins([
      { ...registered, editorKey: 'https://untrusted.example/editor.js' },
    ])[0].enabled,
    false,
  );
  const legacy = availableTaskPlugins([
    { ...registered, capabilities: undefined },
  ])[0];
  assert.equal(legacy.enabled, false);
  assert.match(legacy.unavailableReason, /后端插件目录缺少能力信息/);
});

test('new projects expose native methods under all four registered data categories', async () => {
  const { availableProjectTypes, taskCategoryPlugins } = await import(
    './labelingTemplates.mjs'
  );
  const capabilities = {
    importer: true,
    inputReader: true,
    resultValidator: true,
    completion: true,
    exporter: true,
  };
  const catalogue = taskTemplates.map(({ id, version, ...template }) => ({
    ...template,
    templateId: id,
    templateVersion: version,
    capabilities,
  }));
  const categories = taskCategoryPlugins.map((item) => ({
    ...item,
    enabled: true,
  }));
  const types = availableProjectTypes(catalogue, categories);
  assert.deepEqual(
    types.map((item) => item.name),
    ['整图单标签分类', '时序窗口标注', '结构化范围标注', '半结构化关系标注'],
  );
  assert.deepEqual(
    types.map((item) => item.templateId),
    [
      'image-classification',
      'time-series-window',
      'structured-range-annotation',
      'semi-structured-relation-annotation',
    ],
  );
  assert.deepEqual(
    types.map((item) => item.categoryTemplateId),
    ['image', 'time-series', 'structured', 'semi-structured'],
  );
  assert.equal(
    taskTemplates.find((item) => item.id === 'image-multilabel')?.enabled,
    true,
  );
  assert.equal(
    taskTemplates.find((item) => item.id === 'image-multilabel')
      ?.projectCreation,
    false,
  );
  assert.equal(
    resolveTaskTemplate({
      templateId: 'image-multilabel',
      templateVersion: '1.0.0',
    }).resultFormat,
    'image-multilabel-v1',
  );
  assert.ok(types.every((item) => item.enabled));
  assert.equal(
    availableProjectTypes(
      catalogue.map((item) =>
        item.templateId === 'image-classification'
          ? { ...item, categoryId: 'time-series' }
          : item,
      ),
      categories,
    )[0].enabled,
    false,
  );
  assert.equal(availableProjectTypes(catalogue, [])[0].enabled, false);
  assert.equal(
    availableProjectTypes(
      catalogue,
      categories.filter((item) => item.categoryId !== 'time-series'),
    )[1].enabled,
    false,
  );
  assert.equal(
    availableProjectTypes(
      catalogue.map((item) =>
        item.templateId === 'time-series-window'
          ? { ...item, categoryVersion: '1.0.0' }
          : item,
      ),
      categories,
    )[1].enabled,
    false,
  );
  assert.equal(
    availableProjectTypes(catalogue, [
      { ...taskCategoryPlugins[0], categoryVersion: '2.0.0' },
    ])[0].enabled,
    false,
  );
  assert.equal(
    availableProjectTypes(catalogue, [
      { ...taskCategoryPlugins[0], enabled: false },
    ])[0].enabled,
    false,
  );
  assert.equal(
    resolveTaskTemplate(
      catalogue.find((item) => item.templateId === 'time-series-window'),
    ).editorKey,
    'time-series-window-editor',
  );
  assert.ok(
    availableProjectTypes(
      catalogue.filter(
        (item) =>
          ![
            'IMAGE_CLASSIFICATION',
            'IMAGE_MULTILABEL',
            'TIME_SERIES',
            'STRUCTURED',
            'SEMI_STRUCTURED',
          ].includes(item.taskType),
      ),
      categories,
    ).every((item) => !item.enabled),
  );
  assert.ok(
    availableProjectTypes(
      catalogue.map((item) => ({ ...item, creationAvailable: false })),
      categories,
    ).every((item) => !item.enabled),
  );
  assert.ok(
    availableProjectTypes(
      catalogue.map((item) => ({ ...item, templateVersion: '9.0.0' })),
      categories,
    ).every((item) => !item.enabled),
  );
});
