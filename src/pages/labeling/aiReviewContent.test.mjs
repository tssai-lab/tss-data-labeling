import assert from 'node:assert/strict';
import test from 'node:test';
import * as icons from '@ant-design/icons';
import dayjs from 'dayjs';
import { flushHooks, renderHooks as renderComponent } from '../../../scripts/qa/render-hook-component.mjs';

const renderHooks = (entry, props, dependencies) =>
  renderComponent(entry, props, {
    dayjs: { default: dayjs }, '@ant-design/icons': icons,
    './workspaceUi.less': { default: {} },
    './annotationWorkspace.less': { default: {} },
    ...dependencies,
  });

const text = (node) =>
  (node?.props?.children || [])
    .filter((item) => typeof item !== 'boolean')
    .map((item) => (typeof item === 'object' ? text(item) : item))
    .join('');

const renderAiReview = (props) =>
  renderHooks(new URL('./AiDemoReview.tsx', import.meta.url), props, {
    antd: {
      App: { useApp: () => ({ message: { error: assert.fail } }) },
      Button: 'Button', Card: 'Card', Input: { TextArea: 'TextArea' }, Modal: 'Modal',
      Space: 'Space', Table: 'Table', Tag: 'Tag',
      Typography: { Text: 'Text' },
    },
    './presentation': { pageSummary: () => '' },
    './SpecSettingsUi': { DisabledAction: 'DisabledAction', HelpHint: 'HelpHint' },
    './workspaceUi.less': { default: {} },
    './RecordDataEditor': { default: 'RecordDataEditor' },
    './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
    './useAiSampleImage': { aiSampleName: (sample) => sample.sampleId },
    '@/services/labeling': { describeLabelingError: (error) => error.message, operationKey: () => 'key' },
  });

test('AI review shows the saved reason and opens the linked rework execution', () => {
  const results = [
    { sample: { sampleId: 'returned' }, status: '需重标', reason: '请核对公司名称' },
    { sample: { sampleId: 'pending' }, status: '待核查' },
    { sample: { sampleId: 'replaced' }, status: '已被新结果替代', reason: '重新核对人员',
      reworkExecutionId: 'new-execution', reviewable: true },
  ];
  const opened = [];
  const r = renderAiReview({ projectId: 'project', results, onOpenRework: (id) => opened.push(id) });
  r.render();
  const table = r.nodes('Table')[0];
  const status = table.props.columns.find((column) => column.dataIndex === 'status');
  assert.match(text(status.render(results[0].status, results[0])), /请核对公司名称/);
  assert.doesNotMatch(text(status.render(results[1].status, results[1])), /请核对公司名称/);
  const replaced = status.render(results[2].status, results[2]);
  assert.match(text(replaced), /已被新结果替代.*重新核对人员/);
  assert.equal(table.props.rowSelection.getCheckboxProps(results[2]).disabled, true);
  replaced.props.children.find((node) => node?.type === 'Button').props.onClick();
  assert.deepEqual(opened, ['new-execution']);
  r.dispose();
});

test('AI review cancels selected accepted candidates from the toolbar after a reason is entered', async () => {
  const rows = [
    { sample: { sampleId: 'accepted' }, status: '已确认', reviewable: true },
    { sample: { sampleId: 'pending' }, status: '待核查', reviewable: true },
    { sample: { sampleId: 'accepted-2' }, status: '已确认', reviewable: true },
    { sample: { sampleId: 'accepted-3' }, status: '已确认', reviewable: true },
  ];
  const writes = [];
  const r = renderAiReview({ projectId: 'project', results: rows, onChange: async (result) => writes.push(result) });
  r.render();
  const toolbar = () => r.nodes('Card')[0].props.extra.props.children
    .map((node) => node?.props?.children?.[0]).filter((node) => node?.type === 'Button');
  assert.deepEqual(toolbar().map(text), ['确认', '取消确认', '重标']);
  const selection = () => r.nodes('Table')[0].props.rowSelection;
  assert.equal(selection().getCheckboxProps(rows[0]).disabled, false);
  assert.equal(toolbar()[1].props.disabled, true);
  selection().onChange(['accepted', 'pending']);
  r.render();
  assert.ok(toolbar().every((button) => button.props.disabled));
  selection().onChange(['accepted', 'accepted-2']);
  r.render();
  assert.equal(toolbar()[1].props.disabled, false);
  toolbar()[1].props.onClick();
  r.render();
  assert.equal(r.nodes('Modal')[0].props.okButtonProps.disabled, true);
  r.nodes('TextArea')[0].props.onChange({ target: { value: ' 重新核查 ' } });
  r.render();
  r.nodes('Modal')[0].props.onOk();
  await flushHooks();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].status, '待核查');
  assert.equal(writes[0][0].reason, '重新核查');
  assert.equal(writes[0][1], rows[1]);
  assert.equal(writes[0][2].status, '待核查');
  assert.equal(writes[0][3], rows[3]);
  r.dispose();
});

test('AI revision starts from the original candidate and confirms edits with a reason', async () => {
  const row = { sample: { sampleId: 'record' }, status: '待核查', reviewable: true,
    resultId: 'candidate', annotationResult: { labelId: 'normal' }, reviewRevision: 2 };
  const writes = [];
  const r = renderAiReview({
    projectId: 'project', project: { projectId: 'project', taskType: 'IMAGE_CLASSIFICATION' },
    specification: { specVersionId: 'spec', schemaVersion: '1' }, showImages: true,
    results: [row], onRevise: async (...args) => writes.push(args),
  });
  r.render();
  const status = r.nodes('Table')[0].props.columns.find(({ title }) => title === '核查状态');
  const openRevision = status.render(row.status, row).props.children.find((node) => node?.type === 'Button').props.onClick;
  openRevision();
  r.render();
  const editor = () => r.nodes('ProjectSampleEditor')[0].props;
  const cancelRevision = () => r.nodes('Modal').find((node) => node.props.title === '修改 AI 候选').props.footer;
  assert.equal(text(cancelRevision()), '取消修改');
  editor().onGuard(() => false);
  cancelRevision().props.onClick();
  r.render();
  assert.equal(r.nodes('ProjectSampleEditor').length, 1);
  editor().onGuard(() => true);
  cancelRevision().props.onClick();
  r.render();
  assert.equal(r.nodes('ProjectSampleEditor').length, 0);
  assert.equal(writes.length, 0);
  openRevision();
  r.render();
  const result = { labelId: 'other' };
  assert.equal(editor().result, row.annotationResult);
  assert.equal(editor().confirmRevision, true);
  await assert.rejects(editor().onSave(result), /修订原因/);
  r.nodes('TextArea').find((node) => node.props['aria-label'] === '修订原因')
    .props.onChange({ target: { value: '纠正分类' } });
  r.render();
  await editor().onSave(result);
  assert.deepEqual(writes, [[row, result, '纠正分类', 'key']]);
  assert.equal(row.annotationResult.labelId, 'normal');
  r.render();
  assert.equal(r.nodes('ProjectSampleEditor').length, 0);
  r.dispose();
});

test('AI review shows loaded candidates and only permits changes on writable projects', async () => {
  const writes = [];
  const props = {
    results: [
      { sample: { sampleId: 's' }, status: '待核查', reviewable: true },
    ],
    onChange: async (rows) => writes.push(rows),
    readOnly: true,
  };
  const input = Object.assign(() => {}, {});
  const r = renderHooks(new URL('./AiDemoReview.tsx', import.meta.url), props, {
    antd: {
      App: { useApp: () => ({ message: { error() {} } }) },
      Button: 'Button',
      Card: 'Card',
      Input: input,
      Space: 'Space',
      Table: 'Table',
      Tag: 'Tag',
      Typography: { Paragraph: 'Paragraph', Text: 'Text' },
    },
    './workspaceUi.less': { default: {} },
    './RecordDataEditor': { default: 'RecordDataEditor' },
    '@/services/labeling': { describeLabelingError: (error) => error.message },
  });
  r.render();
  assert.equal(r.nodes('Table')[0].props.dataSource.length, 1);
  assert.equal(
    r.nodes('Table')[0].props.rowSelection.getCheckboxProps(props.results[0])
      .disabled,
    true,
  );
  props.readOnly = false;
  r.render();
  r.nodes('Table')[0].props.rowSelection.onChange(['s']);
  r.render();
  const confirm = r.nodes('Card')[0].props.extra.props.children
    .map((node) => node?.props?.children?.[0])
    .find((node) => text(node) === '确认');
  assert.equal(confirm.props.disabled, false);
  await confirm.props.onClick();
  await flushHooks();
  assert.equal(writes.length, 1);
  assert.equal(writes[0][0].status, '已确认');
  r.dispose();
});

test('structured AI review opens the source and frozen candidate without changing the review selection', () => {
  const sample = { sampleId: 'record-1', sourcePath: 'records.csv#row-2', metadata: {} };
  const result = {
    schemaVersion: 'structured-entity-result@1.0.0',
    entities: [{ id: 'ent-1', path: '/description', start: 0, end: 3, labelId: 'person' }],
    relations: [],
  };
  const specification = {
    specVersionId: 'spec', templateId: 'structured-entity-extraction', templateVersion: '1.0.0',
    labels: [{ id: 'person', name: '人物' }],
  };
  const row = { sample, entityResult: result, status: '待核查', reviewable: true };
  const r = renderHooks(new URL('./AiDemoReview.tsx', import.meta.url), {
    projectId: 'project', results: [row], specification,
    onChange() { assert.fail('Opening the preview must not change the result'); },
  }, {
    antd: {
      App: { useApp: () => ({ message: { error() {} } }) },
      Button: 'Button', Card: 'Card', Input: 'Input', Modal: 'Modal', Space: 'Space', Table: 'Table', Tag: 'Tag',
      Typography: { Paragraph: 'Paragraph', Text: 'Text' },
    },
    './workspaceUi.less': { default: {} },
    './RecordDataEditor': { default: 'RecordDataEditor' },
    '@/services/labeling': { describeLabelingError: (error) => error.message },
  });
  r.render();
  const sampleColumn = r.nodes('Table')[0].props.columns.find(({ title }) => title === '样本');
  sampleColumn.render(null, row).props.onClick();
  r.render();
  assert.equal(r.nodes('Table')[0].props.rowSelection.selectedRowKeys.length, 0);
  const [preview] = r.nodes('RecordDataEditor');
  assert.equal(preview.props.path, '/projects/project/samples/record-1/data');
  assert.equal(preview.props.result, result);
  assert.equal(preview.props.entityLabels, specification.labels);
  assert.equal(preview.props.readOnly, true);
  r.nodes('Modal').find((modal) => modal.props.open).props.onCancel();
  r.render();
  assert.equal(r.nodes('Modal').some((modal) => modal.props.open), false);
  r.dispose();
});

test('semi-structured AI review shows the relation and opens its source in relation mode', () => {
  const sample = {
    sampleId: 'record-1', sourcePath: 'records.jsonl#row-1',
    metadata: { record: { person: '周予清', company: { name: '云岫智造' } } },
  };
  const result = {
    schemaVersion: 'semi-structured-relation-result@1.0.0', entities: [],
    relations: [{ from: '/person', to: '/company/name', labelId: 'works_for' }],
  };
  const labels = [{ id: 'works_for', name: '任职于' }];
  const row = { sample, entityResult: result, label: '任职于', status: '待核查', reviewable: true };
  const r = renderHooks(new URL('./AiDemoReview.tsx', import.meta.url), {
    projectId: 'project', results: [row], specification: { taskType: 'SEMI_STRUCTURED', labels },
    onChange() { assert.fail('Opening the preview must not change the result'); },
  }, {
    antd: {
      App: { useApp: () => ({ message: { error() {} } }) },
      Button: 'Button', Card: 'Card', Input: 'Input', Modal: 'Modal', Space: 'Space', Table: 'Table', Tag: 'Tag',
      Typography: { Paragraph: 'Paragraph', Text: 'Text' },
    },
    './workspaceUi.less': { default: {} },
    './RecordDataEditor': { default: 'RecordDataEditor' },
    '@/services/labeling': { describeLabelingError: (error) => error.message },
  });
  r.render();
  const columns = r.nodes('Table')[0].props.columns;
  const relation = columns.find(({ title }) => title === 'AI 候选关系');
  assert.match(text(relation.render(row.label, row)), /周予清 → 任职于 → 云岫智造/);
  columns.find(({ title }) => title === '样本').render(null, row).props.onClick();
  r.render();
  const [preview] = r.nodes('RecordDataEditor');
  assert.equal(preview.props.mode, 'relation');
  assert.equal(preview.props.result, result);
  assert.equal(preview.props.relationLabels, labels);
  assert.equal(preview.props.readOnly, true);
  r.dispose();
});

test('AI execution renders reported stage progress and supports older batch responses', () => {
  let reviewOpened = 0;
  const props = {
    project: { projectId: 'p' }, samples: [], results: [], progress: 25,
    processedSampleCount: 1, running: false, executionStatus: 'FAILED', modelName: 'model', instructions: '',
    onReview: () => { reviewOpened += 1; },
  };
  const r = renderHooks(new URL('./AiExecutionShowcase.tsx', import.meta.url), props, {
    '@ant-design/icons': new Proxy({}, { get: (_target, name) => String(name) }),
    antd: { Table: 'Table', Tag: 'Tag' },
    './aiExecution.less': { default: {} },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    './useAiSampleImage': { aiSampleName: (sample) => sample.sourcePath, useAiSampleImage: () => ({}) },
    '@/services/labeling': {},
  });
  r.render();
  assert.match(text(r.nodes('section')[0]), /执行失败/);
  const stages = () => r.nodes('li').map(text);
  const process = stages();
  assert.equal(process.length, 4);
  assert.match(process.join(' '), /读取样本.*模型推理.*生成候选.*汇总结果/);
  assert.match(text(r.nodes('section')[0]), /已处理\s*1\s*个样本/);
  assert.equal(r.nodes('button').at(-1).props.disabled, true);
  assert.equal(r.nodes('Table')[0].props.locale.emptyText, '本轮暂无候选结果。');
  const statusColumn = r.nodes('Table')[0].props.columns.find((column) => column.title === '执行状态');
  assert.match(text(statusColumn.render(null, {
    status: '执行失败', reason: '在线模型服务欠费，请检查账户余额。 HTTP 400 · Arrearage',
  })), /HTTP 400 · Arrearage/);
  props.running = true;
  props.executionStatus = 'QUEUED';
  r.render();
  assert.match(text(r.nodes('section')[0]), /等待执行/);
  assert.ok(stages().every((stage) => stage.includes('等待')));
  assert.equal(r.nodes('CheckOutlined').length, 0);
  for (const [status, label] of [
    ['RUNNING', '执行中'], ['PARTIAL', '部分完成'], ['SUCCEEDED', '候选生成完成'],
  ]) {
    props.executionStatus = status;
    props.running = status === 'RUNNING';
    r.render();
    assert.ok(text(r.nodes('section')[0]).includes(label));
    const complete = status === 'SUCCEEDED';
    assert.deepEqual(stages().map((stage) => stage.includes('完成')), Array(4).fill(complete));
    assert.equal(r.nodes('CheckOutlined').length, complete ? 4 : 0);
  }
  Object.assign(props, {
    executionStatus: 'RUNNING', running: true, executionSampleCount: 5,
    stageProgress: {
      sampleReadCount: 5, inferenceRunningCount: 1, inferenceCompletedCount: 3,
      candidateCount: 3, resultsSummarized: false,
    },
  });
  r.render();
  const stageLabels = () => stages().map((stage) => stage.match(/等待|进行中|完成/)?.[0]);
  assert.deepEqual(stageLabels(), ['完成', '进行中', '进行中', '等待']);
  assert.equal(r.nodes('CheckOutlined').length, 1);
  assert.equal(r.nodes('LoadingOutlined').length, 2);
  assert.ok(stages().every((stage) => !/\d/.test(stage)));

  props.executionStatus = 'PARTIAL';
  props.running = false;
  props.stageProgress = { ...props.stageProgress, inferenceRunningCount: 0, resultsSummarized: true };
  r.render();
  assert.deepEqual(stageLabels(), ['完成', undefined, undefined, '完成']);
  assert.equal(r.nodes('LoadingOutlined').length, 0);
  props.executionStatus = 'CANCELLED';
  const cancelledSample = { sampleId: 'cancelled', sourcePath: 'cancelled.jpg', metadata: {} };
  props.samples = [cancelledSample];
  props.results = [{ sample: cancelledSample, label: '—', status: '已取消', confidence: null }];
  r.render();
  assert.match(text(r.nodes('section')[0]), /1 个已取消/);
  assert.doesNotMatch(text(r.nodes('section')[0]), /执行失败/);
  const cancelledStatus = r.nodes('Table')[0].props.columns.find((column) => column.title === '执行状态');
  assert.equal(text(cancelledStatus.render(null, props.results[0])), '已取消');

  props.executionStatus = 'SUCCEEDED';
  props.results = [{ sample: cancelledSample, label: '正常', status: '已被新结果替代', reviewable: false }];
  r.render();
  assert.match(text(r.nodes('section')[0]), /本候选已被确认的新结果替代/);
  assert.match(text(r.nodes('footer')[0]), /本轮没有待核查的候选/);
  const reviewButton = r.nodes('button').find((node) => text(node).includes('前往核查与重标'));
  assert.equal(reviewButton.props.disabled, false);
  reviewButton.props.onClick();
  assert.equal(reviewOpened, 1);
  r.dispose();
});

test('demonstration displays sample results without loading or reviewing project data', () => {
  const sample = { sampleId: 'example-1', sourcePath: '示例图片', metadata: {}, mediaType: 'image/png' };
  let started = 0, imageRequests = 0;
  const r = renderHooks(new URL('./AiExecutionShowcase.tsx', import.meta.url), {
    project: { projectId: 'p', taskType: 'IMAGE_CLASSIFICATION' }, samples: [sample],
    results: [{ sample, label: '正常', confidence: 0.96, status: '待核查' }],
    progress: 100, running: false, modelName: '示例模型', instructions: '', demonstration: true,
    onStart: () => started++,
  }, {
    '@ant-design/icons': new Proxy({}, { get: (_target, name) => String(name) }),
    antd: { Table: 'Table', Tag: 'Tag' }, './aiExecution.less': { default: {} },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    './RecordDataEditor': { default: 'RecordDataEditor' },
    './useAiSampleImage': { aiSampleName: (item) => item.sourcePath, useAiSampleImage: (_project, _id, _media, enabled) => { if (enabled) imageRequests++; return { url: '', loading: false }; } },
  });
  r.render();
  assert.match(text(r.nodes('section')[0]), /正常/);
  assert.match(text(r.nodes('div').find((node) => node.props.role === 'note')), /示例数据/);
  assert.equal(imageRequests, 0);
  const action = r.nodes('button').at(-1);
  assert.equal(action.props.disabled, false);
  action.props.onClick();
  assert.equal(started, 1);
  r.dispose();
});

test('time-series execution previews candidate windows on the authorized sample', () => {
  const sample = { sampleId: 'sample-1', sourcePath: 'energy.json', metadata: {}, mediaType: 'application/json' };
  const windowResult = {
    schemaVersion: '2.0.0',
    windows: [{ id: 'prediction-0', startTime: 1000, endTime: 2000, labelId: 'spike' }],
  };
  const r = renderHooks(new URL('./AiExecutionShowcase.tsx', import.meta.url), {
    project: { projectId: 'project-1', taskType: 'TIME_SERIES' }, samples: [sample],
    results: [{ sample, windowResult, label: '尖峰', confidence: null, status: '待核查' }],
    progress: 100, running: false, modelName: '模型', instructions: '',
    specLabels: [{ id: 'spike', name: '尖峰' }],
  }, {
    '@ant-design/icons': new Proxy({}, { get: (_target, name) => String(name) }),
    antd: { Table: 'Table', Tag: 'Tag' },
    './aiExecution.less': { default: {} },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    '@/services/labeling': {},
  });
  r.render();
  const [preview] = r.nodes('TimeSeriesWindowEditor');
  assert.equal(preview.props.path, '/projects/project-1/samples/sample-1/data');
  assert.equal(preview.props.readOnly, true);
  assert.equal(preview.props.result, windowResult);
  r.dispose();
});
