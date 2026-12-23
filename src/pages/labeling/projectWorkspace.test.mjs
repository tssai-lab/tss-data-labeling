import assert from 'node:assert/strict';
import test from 'node:test';
import dayjs from 'dayjs';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';
import { taskCategoryPlugins, taskTemplates } from '../../services/labelingTemplates.mjs';

function workspace(taskType = 'IMAGE_CLASSIFICATION', { root = false, catalogue = [], collect } = {}) {
  const location = { pathname: root ? '/labeling' : '/labeling/projects/historical', search: '?panel=publish' };
  const spec = { specVersionId: 'frozen', versionNo: 1, schemaVersion: 'image-classification-v1', labels: [{ id: 'normal', name: '正常' }], instructions: '冻结规范', editorConfig: null };
  const project = { projectId: 'historical', name: '历史项目', taskType, status: 'OPEN', specVersions: [spec] };
  const sample = { sampleId: 'sample-1', metadata: {}, sourcePath: 'normal.jpg', mediaType: 'image/jpeg' };
  const requested = [];
  const stageProgress = {
    sampleReadCount: 1, inferenceRunningCount: 0, inferenceCompletedCount: 1,
    candidateCount: 1, resultsSummarized: true,
  };
  const execution = { executionId: 'run-1', projectId: project.projectId, specVersionId: spec.specVersionId, status: 'SUCCEEDED', sampleCount: 1, pendingCount: 0, stageProgress };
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
    '@/services/labeling': { labelingJson: async (path) => { requested.push(path); return path === '/task-templates' ? catalogue : path === '/task-categories' ? taskCategoryPlugins.map((category) => ({ ...category, enabled: true })) : path.startsWith('/ai-executions/') ? execution : project; }, describeLabelingError: (error) => error.message, operationKey: () => 'fixture-key', post: async (path, body) => { requested.push({ path, body }); return path.endsWith('/prelabel-runs') ? execution : project; } },
    '@/services/nativeLabeling': { collectPages: async (path, signal, onProgress) => {
      requested.push(path);
      if (collect) return collect(path, signal, onProgress);
      return path.endsWith('/input-samples') ? [sample] : [];
    } },
    './LoadingFeedback': { default: 'LoadingFeedback' },
  };
  for (const name of ['ProjectFlowNavigation', 'NativeDataPreparation', 'NativeOutcome', 'NativePublish', 'ParallelPublish', 'NativeReview', 'NativeAi', 'ProjectAiExecution', 'NativeSpecSettings', 'StatusBadge', 'WorkspaceLayout', 'ProjectManagement', 'ProjectBreadcrumbs', 'SectionPageHeader', 'SearchHighlight', 'ProjectHeader']) dependencies[`./${name}`] = { default: name };
  const runtime = renderHooks(new URL('./ServerWorkspace.tsx', import.meta.url), {}, dependencies, { setTimeout, clearTimeout });
  return { runtime, requested, project, spec, sample, location, stageProgress };
}

test('大项目加载期间显示真实读取数量，完成后移除提示，刷新时重新计数', async () => {
  let reportProgress;
  let finishResources;
  const { runtime: r, location } = workspace('TIME_SERIES', { collect: async (path, signal, onProgress) => {
    if (path.endsWith('/input-resources')) {
      reportProgress = onProgress;
      return new Promise((resolve) => { finishResources = resolve; });
    }
    onProgress?.(0);
    return [];
  } });
  location.search = '?panel=data';
  const text = (node) => typeof node === 'string' || typeof node === 'number'
    ? String(node) : (node?.props?.children || []).map(text).join('');
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 1);
    reportProgress(100); r.render();
    assert.match(text(r.nodes('LoadingFeedback')[0]), /100 条解析记录/);
    reportProgress(200); r.render();
    assert.match(text(r.nodes('LoadingFeedback')[0]), /200 条解析记录/);
    finishResources([]); await flushHooks(); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 0);
    const data = r.nodes('NativeDataPreparation')[0];
    assert.equal(data.props.loadingProgress, undefined);
    data.props.refresh(); r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('NativeDataPreparation')[0].props.loadingProgress.resources, 0);
    reportProgress(100); r.render();
    assert.equal(r.nodes('NativeDataPreparation')[0].props.loadingProgress.resources, 100);
    finishResources([]); await flushHooks(); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 0);
  } finally { r.dispose(); }
});

test('项目读取失败后移除等待提示并展示错误', async () => {
  const { runtime: r } = workspace('TIME_SERIES', { collect: async () => { throw new Error('样本读取失败'); } });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 0);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '样本读取失败'));
  } finally { r.dispose(); }
});

test('historical and native projects use the same workflow panels and load every data source', async () => {
  for (const taskType of ['IMAGE_CLASSIFICATION', 'TIMESERIES_ANNOTATION']) {
    const { runtime: r, requested, spec } = workspace(taskType);
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('ProjectFlowNavigation')[0].props.items.map((item) => item.key).join(','), 'data,settings,publish,review,outcome');
    const publish = r.nodes('ParallelPublish')[0];
    assert.equal(publish.props.version.specVersionId, spec.specVersionId);
    assert.equal(publish.props.version.schemaVersion, spec.schemaVersion);
    assert.equal(publish.props.version.labels[0].id, 'normal');
    for (const endpoint of ['input-samples', 'input-resources', 'sample-reviews', 'submissions', 'final-snapshots']) assert.ok(requested.includes(`/projects/historical/${endpoint}`));
    r.dispose();
  }
});

test('opening a published AI execution preserves the real execution for review', async () => {
  const { runtime: r, spec, sample, location, stageProgress } = workspace();
  r.render(); await flushHooks(); r.render();
  r.nodes('ParallelPublish')[0].props.onOpenExecution({ executionId: 'run-1', projectId: 'historical', specVersionId: 'frozen', status: 'SUCCEEDED', sampleCount: 1, pendingCount: 0 }, [sample], spec, 'Qwen');
  await flushHooks(); r.render(); await flushHooks(); r.render();
  assert.equal(r.nodes('ProjectFlowNavigation')[0].props.activeKey, 'publish');
  assert.equal(r.nodes('ProjectAiExecution').length, 1);
  assert.equal(r.nodes('ProjectAiExecution')[0].props.session.execution.stageProgress, stageProgress);
  assert.equal(r.nodes('ProjectAiExecution')[0].props.session.execution.sampleCount, 1);
  location.search = '?panel=publish'; r.render(); r.render();
  assert.ok(r.nodes('ParallelPublish')[0]);
  assert.equal(r.nodes('ProjectAiExecution').length, 0);
  location.search = '?panel=review'; r.render(); r.render();
  assert.ok(Array.isArray(r.nodes('NativeReview')[0].props.aiResults));
  r.dispose();
});

test('AI execution page delegates server history recovery without injecting demonstration data', async () => {
  const { runtime: r, location, requested, project, sample } = workspace();
  location.search = '?panel=ai';
  try {
    r.render(); await flushHooks(); r.render();
    const panel = r.nodes('ProjectAiExecution')[0];
    assert.equal(panel.props.project.projectId, project.projectId);
    assert.equal(panel.props.samples[0].sampleId, sample.sampleId);
    assert.equal(panel.props.session, undefined);
    assert.equal(panel.props.demonstration, undefined);
    assert.equal(r.nodes('NativeAi').length, 0);
    assert.equal(requested.some((item) => item?.path?.endsWith('/prelabel-runs')), false);
    panel.props.onExecutionChange('history/run');
    assert.equal(location.search, '?panel=ai&executionId=history%2Frun');
    panel.props.onStart();
    assert.equal(location.search, '?panel=publish');
  } finally { r.dispose(); }
});

test('数据管理不提供快捷发布，标注设置与发布任务从顶部独立进入', async () => {
  const { runtime: r, location } = workspace();
  location.search = '?panel=data';
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('NativeDataPreparation')[0].props.onPublish, undefined);
    r.nodes('ProjectFlowNavigation')[0].props.onChange('settings');
    r.render(); r.render();
    assert.equal(location.search, '?panel=settings');
    assert.equal(r.nodes('NativeSpecSettings').length, 1);
    r.nodes('ProjectFlowNavigation')[0].props.onChange('publish');
    r.render(); r.render();
    assert.equal(location.search, '?panel=publish');
    assert.equal(r.nodes('ProjectFlowNavigation')[0].props.activeKey, 'publish');
    assert.equal(r.nodes('ParallelPublish')[0].props.initialSelection, undefined);
  } finally { r.dispose(); }
});

test('核查发起重标仍将限定样本带到发布任务，普通发布入口可退出重标范围', async () => {
  const { runtime: r, location, spec } = workspace();
  location.search = '?panel=review';
  const scope = { ids: ['sample-1'], references: { 'sample-1': 'old-submission' },
    referenceKind: 'HUMAN_SUBMISSION', specVersionId: spec.specVersionId };
  try {
    r.render(); await flushHooks(); r.render();
    r.nodes('NativeReview')[0].props.rework(scope);
    r.render(); r.render();
    assert.equal(location.search, '?panel=publish');
    assert.deepEqual(r.nodes('ParallelPublish')[0].props.rework, scope);
    assert.deepEqual(Array.from(r.nodes('ParallelPublish')[0].props.initialSelection), ['sample-1']);
    r.nodes('ProjectFlowNavigation')[0].props.onTabClick('publish');
    r.render(); r.render();
    assert.equal(r.nodes('ParallelPublish')[0].props.rework, undefined);
    assert.equal(r.nodes('ParallelPublish')[0].props.initialSelection, undefined);
  } finally { r.dispose(); }
});


test('project creation selects among all four data categories and their installed annotation methods', async () => {
  const capabilities = { importer: true, inputReader: true, resultValidator: true, completion: true, exporter: true };
  const catalogue = taskTemplates.map(({ id, version, projectCreation, ...item }) => ({
    ...item,
    templateId: id,
    templateVersion: version,
    enabled: true,
    capabilities,
    projectCreation,
  }));
  const cases = [
    ['image', 'IMAGE_CLASSIFICATION', ['整图单标签分类']],
    ['time-series', 'TIME_SERIES', ['时序窗口标注']],
    ['structured', 'STRUCTURED', ['结构化实体抽取']],
    ['semi-structured', 'SEMI_STRUCTURED', ['半结构化关系标注']],
  ];
  for (const [categoryId, taskType, expectedMethods] of cases) {
  const { runtime: r, requested } = workspace('IMAGE_CLASSIFICATION', { root: true, catalogue });
  r.render(); await flushHooks(); r.render();
  const select = r.nodes('Select').find((node) => node.props['aria-label'] === '任务类别');
  assert.deepEqual(Array.from(select.props.options, (option) => option.label), ['图像标注', '时序标注', '结构化标注', '半结构化标注']);
  assert.equal(select.props.value, undefined);
  select.props.onChange(categoryId);
  r.render();
  const method = r.nodes('Select').find((node) => node.props['aria-label'] === '标注方式');
  assert.deepEqual(Array.from(method.props.options, (option) => option.label), expectedMethods);
  assert.equal(r.nodes('Modal')[0].props.okButtonProps.disabled, true);
  const plugin = catalogue.find((item) => item.categoryId === categoryId && item.projectCreation);
  assert.ok(plugin, `缺少 ${categoryId} 的可创建插件`);
  method.props.onChange(plugin.templateId);
  r.nodes('Input').find((node) => node.props['aria-label'] === '项目名称').props.onChange({ target: { value: '插件项目' } });
  r.render();
  r.nodes('Modal')[0].props.onOk(); await flushHooks();
  const call = requested.find((item) => item?.path === '/projects');
  assert.equal(call.body.taskType, plugin.taskType);
  assert.equal(call.body.templateId, plugin.templateId);
  assert.equal(call.body.templateVersion, plugin.templateVersion);
  assert.equal(plugin.taskType, taskType);
  r.dispose();
  }
});

test('project creation opens and explains missing backend capabilities without submitting an unavailable plugin', async () => {
  const plugin = { templateId: 'image-classification', templateVersion: '1.0.0', name: '整图单标签分类', taskType: 'IMAGE_CLASSIFICATION', editorKey: 'image-classification-editor', enabled: true };
  const { runtime: r, requested } = workspace('IMAGE_CLASSIFICATION', { root: true, catalogue: [plugin] });
  r.render(); await flushHooks(); r.render();
  const button = r.nodes('SectionPageHeader')[0].props.actions;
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
