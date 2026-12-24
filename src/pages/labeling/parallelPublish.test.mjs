import assert from 'node:assert/strict';
import test from 'node:test';
import * as icons from '@ant-design/icons';
import dayjs from 'dayjs';
import { flushHooks, renderHooks as renderComponent } from '../../../scripts/qa/render-hook-component.mjs';

const renderHooks = (entry, props, dependencies) =>
  renderComponent(entry, props, {
    dayjs: { default: dayjs }, '@ant-design/icons': icons,
    '../../services/labeling': dependencies['@/services/labeling'],
    '../../services/nativeLabeling': dependencies['@/services/nativeLabeling'],
    ...dependencies,
  });

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
const button = (r, label) => r.nodes('Button').find((node) => text(node).includes(label));

test('freezes the selected scope and submits legacy agents and an online model in one idempotent publication', async () => {
  const samples = ['a', 'b', 'c'].map((sampleId) => ({ sampleId, sourcePath: `${sampleId}.jpg`, metadata: {} }));
  const agents = ['agent-1', 'agent-2'].map((agentId) => ({ agentId, enabled: true, displayName: agentId, modelVersion: 'v1' }));
  const calls = [], selectedCalls = [];
  const input = Object.assign(() => {}, { Search: 'Search', TextArea: 'TextArea' });
  const r = renderHooks(new URL('./ParallelPublish.tsx', import.meta.url), {
    project: { projectId: 'p', status: 'OPEN', taskType: 'IMAGE_CLASSIFICATION' }, samples,
    version: { specVersionId: 'v', versionNo: 1 }, specVersions: [], reviews: [],
    onVersionChange() {}, refresh() {}, onExecutions() {}, onOpenExecution() {},
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Input: input, InputNumber: 'InputNumber', Select: 'Select', Space: 'Space', Steps: 'Steps', Table: 'Table', Tag: 'Tag', Typography: { Text: 'Text' } },
    '@/services/labeling': { describeLabelingError: (e) => e.message, operationKey: () => `key-${calls.length}-${selectedCalls.length}`, labelingJson: async (path) => path === '/model-connections' ? [{ connectionId: 'online-1', displayName: '在线模型', modelVersion: 'test-model' }] : [], post: async (_url, body, key) => { calls.push({body, key}); if (calls.length === 1) throw Object.assign(Error('请求的资源不存在'), { status: 404, code: 'RESOURCE_NOT_FOUND' }); return { publicationGroupId: 'g', selectionId: 'snapshot', specVersionId: 'v', sampleCount: 3, humanPlan: { packages: [{}, {}] }, executions: [] }; } },
    '@/services/labelingOwner': { ownerApi: { agents: async () => agents, select: async (_project, body, key) => { selectedCalls.push({ body, key }); return { selectionId: 'snapshot', count: 3, expiresAt: 'later' }; } } },
    '@/services/nativeLabeling': { collectPages: async (path) => path.includes('/results?') ? samples.map((s) => ({ sampleId: s.sampleId, reviewRevision: 0, reviewStatus: 'PENDING' })) : samples.map((s) => ({ sampleId: s.sampleId, reviewRevision: 0, resultId: null })) },
    './workspaceUi.less': { default: {} },
  });
  r.render(); await flushHooks(); r.render();
  r.nodes('Table')[0].props.rowSelection.columnTitle.props.onChange({ target: { checked: true } });
  r.nodes('Checkbox')[1].props.onChange({ target: { checked: true } });
  r.render(); await flushHooks(); r.render();
  button(r, '下一步：配置任务').props.onClick(); r.render();
  const modelTable = r.nodes('Table').find((table) => table.props.rowKey === 'agentId');
  const onlineModel = modelTable.props.dataSource.find((row) => row.connectionId === 'online-1');
  assert.equal(onlineModel.displayName, 'test-model');
  assert.equal(modelTable.props.columns[1].render(undefined, onlineModel), null);
  modelTable.props.rowSelection.onChange(['agent-1', 'agent-2', 'online-1']); r.render();
  button(r, '下一步：确认发布').props.onClick(); await flushHooks(); r.render();
  assert.equal(selectedCalls[0].body.purpose, 'PUBLISH');
  assert.deepEqual(Array.from(selectedCalls[0].body.items, (item) => item.sampleId), ['a','b','c']);
  assert.equal(r.nodes('Steps')[0].props.items[0].disabled, false);
  r.nodes('Steps')[0].props.onChange(1); r.render();
  assert.ok(button(r, '下一步：确认发布'));
  button(r, '下一步：确认发布').props.onClick(); await flushHooks(); r.render();
  assert.equal(selectedCalls.length, 2);
  button(r, '确认发布').props.onClick(); await flushHooks(); r.render();
  assert.ok(r.nodes('Alert').some((node) => String(node.props.message).includes('发布服务或所选资源暂不可用')));
  button(r, '确认发布').props.onClick(); await flushHooks(); r.render();
  assert.equal(calls[0].key, calls[1].key);
  assert.equal(calls[1].body.selectionId, 'snapshot');
  assert.equal(calls[1].body.human, true);
  assert.deepEqual(Array.from(calls[1].body.agentIds), ['agent-1', 'agent-2']);
  assert.deepEqual(Array.from(calls[1].body.connectionIds), ['online-1']);
  r.dispose();
});

test('publication uses project-wide statuses across specifications and refreshes after review changes', async () => {
  const samples = ['accepted', 'pending', 'rework', 'empty'].map((sampleId) => ({
    sampleId, sourcePath: `${sampleId}.jpg`, metadata: {},
  }));
  const props = {
    project: { projectId: 'p', status: 'OPEN', specVersions: [{ specVersionId: 'old' }, { specVersionId: 'new' }] },
    samples, version: { specVersionId: 'new' }, specVersions: [],
    reviews: [
      { sampleId: 'accepted', specVersionId: 'old', status: 'ACCEPTED' },
      { sampleId: 'rework', specVersionId: 'old', status: 'NEEDS_REVISION' },
    ],
    onVersionChange() {}, refresh() {}, onExecutions() {}, onOpenExecution() {},
  };
  const input = Object.assign(() => {}, { Search: 'Search', TextArea: 'TextArea' });
  const requested = [];
  const r = renderHooks(new URL('./ParallelPublish.tsx', import.meta.url), props, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Input: input, InputNumber: 'InputNumber', Select: 'Select', Space: 'Space', Steps: 'Steps', Table: 'Table', Tag: 'Tag', Typography: { Text: 'Text' } },
    '@/services/labeling': { labelingJson: async () => [], describeLabelingError: (e) => e.message, operationKey() {}, post() {} },
    '@/services/labelingOwner': { ownerApi: {} },
    '@/services/nativeLabeling': { collectPages: async (path) => {
      requested.push(path);
      return path.endsWith('old') ? ['accepted', 'pending', 'rework'].map((sampleId) => ({ sampleId, hasResult: true })) : [];
    } },
    './workspaceUi.less': { default: {} },
  });
  const statuses = () => {
    const table = r.nodes('Table')[0];
    return Array.from(table.props.dataSource, (row) => table.props.columns[2].render(undefined, row));
  };
  r.render(); await flushHooks(); r.render();
  assert.deepEqual(requested.sort(), ['/projects/p/results?specVersionId=new', '/projects/p/results?specVersionId=old']);
  assert.deepEqual(statuses(), ['已确认', '待核查', '需重标', '未标注']);
  assert.equal(r.nodes('Table')[0].props.rowSelection.getCheckboxProps(samples[0]).disabled, true);
  const table = () => r.nodes('Table')[0];
  const filter = table().props.columns[2];
  assert.deepEqual(Array.from(filter.filters, (option) => option.text), ['未标注', '待核查', '需重标', '已确认']);
  table().props.onChange({ current: 1 }, { reviewStatus: ['UNREVIEWED'] }, {}, { action: 'filter' }); r.render();
  assert.deepEqual(statuses(), ['待核查']);
  props.reviews = [...props.reviews, { sampleId: 'pending', specVersionId: 'old', status: 'ACCEPTED' }];
  r.render(); await flushHooks(); r.render();
  assert.deepEqual(statuses(), []);
  table().props.onChange({ current: 1 }, { reviewStatus: null }, {}, { action: 'filter' });
  r.render();
  assert.deepEqual(statuses(), ['已确认', '已确认', '需重标', '未标注']);
  r.dispose();
});
