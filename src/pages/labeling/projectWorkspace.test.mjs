import assert from 'node:assert/strict';
import test from 'node:test';
import dayjs from 'dayjs';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

function workspace(taskType = 'IMAGE_CLASSIFICATION', { root = false, catalogue = [] } = {}) {
  const location = { pathname: root ? '/labeling' : '/labeling/projects/historical', search: '?panel=publish' };
  const spec = { specVersionId: 'frozen', versionNo: 1, schemaVersion: 'image-classification-v1', labels: [{ id: 'normal', name: '正常' }], instructions: '冻结规范', editorConfig: null };
  const project = { projectId: 'historical', name: '历史项目', taskType, status: 'OPEN', specVersions: [spec] };
  const sample = { sampleId: 'sample-1', metadata: {}, sourcePath: 'normal.jpg', mediaType: 'image/jpeg' };
  const requested = [];
  const execution = { executionId: 'run-1', projectId: project.projectId, specVersionId: spec.specVersionId, status: 'SUCCEEDED', sampleCount: 1, pendingCount: 0 };
  const ui = Object.fromEntries(['Alert', 'Button', 'Card', 'Empty', 'Input', 'Modal', 'Select', 'Space', 'Spin', 'Table', 'Tabs', 'Tag'].map((name) => [name, name]));
  ui.DatePicker = { RangePicker: 'RangePicker' };
  ui.App = { useApp: () => ({ message: { success() {} } }) };
  ui.Form = Object.assign(() => {}, { Item: 'FormItem' });
  ui.Typography = { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' };
  const dependencies = {
    antd: ui,
    dayjs: { default: dayjs },
    '@ant-design/icons': { PlusOutlined: 'PlusIcon' },
    '@umijs/max': { Link: 'Link', useLocation: () => location, useParams: () => ({ projectId: root ? undefined : project.projectId }), history: { block: () => () => {}, push(path) { location.search = path.slice(path.indexOf('?')); } } },
    './index.less': { default: {} },
    '@/services/labeling': { labelingJson: async (path) => { requested.push(path); return path === '/task-templates' ? catalogue : path === '/task-categories' ? [{ categoryId: 'image', categoryVersion: '1.0.0', name: '图像标注', inputFormat: 'image', inputSchemaId: 'image-classification-input@1.0.0', enabled: true }, { categoryId: 'time-series', categoryVersion: '1.0.0', name: '时序标注', inputFormat: 'label-studio-task-v1', inputSchemaId: 'time-series-input@1.0.0', enabled: true }] : path.startsWith('/ai-executions/') ? execution : project; }, describeLabelingError: (error) => error.message, operationKey: () => 'fixture-key', post: async (path, body) => { requested.push({ path, body }); return path.endsWith('/prelabel-runs') ? execution : project; } },
    '@/services/nativeLabeling': { collectPages: async (path) => { requested.push(path); return path.endsWith('/input-samples') ? [sample] : []; } },
  };
  for (const name of ['NativeDataPreparation', 'NativeOutcome', 'NativePublish', 'ParallelPublish', 'NativeReview', 'NativeAi', 'NativeSpecSettings', 'StatusBadge', 'WorkspaceLayout', 'ProjectManagement', 'ProjectBreadcrumbs']) dependencies[`./${name}`] = { default: name };
  const runtime = renderHooks(new URL('./ServerWorkspace.tsx', import.meta.url), {}, dependencies, { setTimeout, clearTimeout });
  return { runtime, requested, project, spec, sample, location };
}

test('historical and native projects use the same workflow panels and load every data source', async () => {
  for (const taskType of ['IMAGE_CLASSIFICATION', 'TIMESERIES_ANNOTATION']) {
    const { runtime: r, requested, spec } = workspace(taskType);
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('Tabs')[0].props.items.map((item) => item.key).join(','), 'data,settings,publish,review,outcome');
    const publish = r.nodes('ParallelPublish')[0];
    assert.equal(publish.props.version.specVersionId, spec.specVersionId);
    assert.equal(publish.props.version.schemaVersion, spec.schemaVersion);
    assert.equal(publish.props.version.labels[0].id, 'normal');
    for (const endpoint of ['input-samples', 'input-resources', 'sample-reviews', 'submissions', 'final-snapshots']) assert.ok(requested.includes(`/projects/historical/${endpoint}`));
    r.dispose();
  }
});

test('opening a published AI execution preserves the real execution for review', async () => {
  const { runtime: r, spec, sample, location, requested } = workspace();
  r.render(); await flushHooks(); r.render();
  r.nodes('ParallelPublish')[0].props.onOpenExecution({ executionId: 'run-1', projectId: 'historical', specVersionId: 'frozen', status: 'SUCCEEDED', sampleCount: 1, pendingCount: 0 }, [sample], spec, 'Qwen');
  await flushHooks(); r.render(); await flushHooks(); r.render();
  assert.ok(r.nodes('Tabs')[0].props.items.some((item) => item.key === 'ai'));
  assert.equal(r.nodes('Tabs')[0].props.activeKey, 'ai');
  assert.equal(r.nodes('NativeAi').length, 1);
  location.search = '?panel=publish'; r.render(); r.render();
  assert.ok(r.nodes('ParallelPublish')[0]);
  assert.equal(r.nodes('Tabs')[0].props.items.some((item) => item.key === 'ai'), true);
  assert.equal(r.nodes('NativeAi').length, 1);
  location.search = '?panel=review'; r.render(); r.render();
  assert.ok(Array.isArray(r.nodes('NativeReview')[0].props.aiResults));
  r.dispose();
});

test('AI execution tab stays available and displays a demonstration before any run', async () => {
  const { runtime: r, location, requested } = workspace();
  location.search = '?panel=ai';
  r.render(); await flushHooks(); r.render();
  assert.ok(r.nodes('Tabs')[0].props.items.some((item) => item.key === 'ai'));
  assert.equal(r.nodes('NativeAi')[0].props.demonstration, true);
  assert.equal(requested.some((item) => item?.path?.endsWith('/prelabel-runs')), false);
  r.nodes('NativeAi')[0].props.onStart();
  assert.equal(location.search, '?panel=publish');
  r.dispose();
});

test('publishing selected samples opens settings and retains the selection for publication', async () => {
  const { runtime: r, location } = workspace();
  location.search = '?panel=data';
  r.render(); await flushHooks(); r.render();
  r.nodes('NativeDataPreparation')[0].props.onPublish(['sample-1']);
  r.render(); r.render();
  assert.equal(location.search, '?panel=settings');
  assert.equal(r.nodes('Tabs')[0].props.activeKey, 'settings');
  assert.deepEqual(Array.from(r.nodes('ParallelPublish')[0].props.initialSelection), ['sample-1']);
  r.dispose();
});


test('project creation selects a category and then the installed annotation method', async () => {
  const capabilities = { importer: true, inputReader: true, resultValidator: true, completion: true, exporter: true };
  const catalogue = [
    { templateId: 'image-classification', taskType: 'IMAGE_CLASSIFICATION', editorKey: 'image-classification-editor' },
    { templateId: 'image-multilabel', taskType: 'IMAGE_MULTILABEL', editorKey: 'image-multilabel-editor' },
    { templateId: 'time-series-window', taskType: 'TIME_SERIES', editorKey: 'time-series-window-editor' },
  ].map((item) => ({ ...item, templateVersion: '1.0.0', enabled: true, capabilities,
    ...(item.taskType.startsWith('IMAGE_') ? { categoryId: 'image', categoryVersion: '1.0.0' }
      : item.taskType === 'TIME_SERIES' ? { categoryId: 'time-series', categoryVersion: '1.0.0' } : {}) }));
  for (const plugin of catalogue.filter((item) => item.templateId !== 'image-multilabel')) {
  const { runtime: r, requested } = workspace('IMAGE_CLASSIFICATION', { root: true, catalogue });
  r.render(); await flushHooks(); r.render();
  const select = r.nodes('Select').find((node) => node.props['aria-label'] === '任务类别');
  assert.deepEqual(Array.from(select.props.options, (option) => option.label), ['图像标注', '时序标注']);
  assert.equal(select.props.value, undefined);
  select.props.onChange(plugin.taskType.startsWith('IMAGE_') ? 'image' : 'time-series');
  r.render();
  const method = r.nodes('Select').find((node) => node.props['aria-label'] === '标注方式');
  assert.deepEqual(Array.from(method.props.options, (option) => option.label),
    plugin.taskType.startsWith('IMAGE_') ? ['整图单标签分类'] : ['时序窗口标注']);
  assert.equal(r.nodes('Modal')[0].props.okButtonProps.disabled, true);
  method.props.onChange(plugin.templateId);
  r.nodes('Input').find((node) => node.props['aria-label'] === '项目名称').props.onChange({ target: { value: '插件项目' } });
  r.render();
  r.nodes('Modal')[0].props.onOk(); await flushHooks();
  const call = requested.find((item) => item?.path === '/projects');
  assert.equal(call.body.taskType, plugin.taskType);
  assert.equal(call.body.templateId, plugin.templateId);
  assert.equal(call.body.templateVersion, '1.0.0');
  r.dispose();
  }
});

test('project creation opens and explains missing backend capabilities without submitting an unavailable plugin', async () => {
  const plugin = { templateId: 'image-classification', templateVersion: '1.0.0', name: '整图单标签分类', taskType: 'IMAGE_CLASSIFICATION', editorKey: 'image-classification-editor', enabled: true };
  const { runtime: r, requested } = workspace('IMAGE_CLASSIFICATION', { root: true, catalogue: [plugin] });
  r.render(); await flushHooks(); r.render();
  const button = r.nodes('Button').find((node) => node.props.children?.includes('创建项目'));
  assert.equal(button.props.disabled, false);
  button.props.onClick(); r.render();
  assert.equal(r.nodes('Modal')[0].props.open, true);
  assert.ok(r.nodes('Alert').some((node) => node.props.message === '暂时没有可用的任务类型'));
  assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '任务类别').props.options[0].disabled, true);
  assert.equal(r.nodes('Modal')[0].props.okButtonProps.disabled, true);
  r.nodes('Modal')[0].props.onOk(); await flushHooks(); r.render();
  assert.equal(requested.some((item) => item?.path === '/projects'), false);
  r.dispose();
});
