import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
const curve = (id) => ({ resourceId: id, batchId: 'batch', sourcePath: `${id}.json`, mediaType: 'application/json',
  metadata: { inputFormat: 'energy-time-series-input-v1', displayName: `站点 ${id}`, pointCount: 24, startTime: 1000, endTime: 2000, datasetVersion: 'energy-v1', sourceTaskId: id } });
const csv = { resourceId: 'csv', batchId: 'batch', sourcePath: 'readings.csv', mediaType: 'text/csv',
  metadata: { columns: ['station', 'time', 'value'], rowCount: 4 } };

function setup(resources, options = {}) {
  const calls = [];
  const errors = [];
  let mappingFailure;
  let refreshes = 0, changes = 0, created = 2;
  const r = renderHooks(new URL('./NativeDataPreparation.tsx', import.meta.url), {
    project: { projectId: 'project', status: 'DRAFT', taskType: 'TIME_SERIES', templateId: 'energy-time-series', templateVersion: '1.0.0', specVersions: [] },
    samples: [], resources, refresh: () => refreshes++, onMappingComplete: () => changes++, busy: false,
    run: async (action) => {
      try { await action(); } catch (error) { errors.push(error); }
    },
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Drawer: 'Drawer',
      Form: Object.assign(() => {}, { Item: 'FormItem' }), Image: 'Image',
      Input: Object.assign(() => {}, { Search: 'Search' }), Select: 'Select', Space: 'Space', Spin: 'Spin', Table: 'Table',
      Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' } },
    '@/services/archiveImport.mjs': { imageImportAdapter: () => ({}) },
    '@/services/labeling': { describeLabelingError: (error) => error.message, labelingJson: async () => [], operationKey: () => 'key',
      post: async (path, body) => {
        calls.push({ path, body });
        if (path.endsWith('/task-mapping') && mappingFailure) throw mappingFailure;
        return path.endsWith('/task-mapping')
          ? { createdTaskCount: 0, mappedTaskCount: 2, previewTaskCount: 2, previewResourceIds: ['a', 'b'] }
          : { createdTaskCount: created, mappedTaskCount: body.tasks.length };
      } },
    '@/services/nativeLabeling': { categoryOf: () => 'Time Series Analysis', collectPages: async () => [] },
    './ArchiveImportPanel': { default: 'ArchiveImportPanel' },
    './SampleQuotaHint': { default: 'SampleQuotaHint' },
    './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    '@/utils/formatDateTime': { formatDisplayDateTime: String },
    './index.less': { default: {} },
  }, { window: { addEventListener() {}, removeEventListener() {}, confirm: options.confirm || (() => true) } });
  return { r, calls, errors, refreshes: () => refreshes, changes: () => changes,
    setCreated: (value) => { created = value; }, setMappingFailure: (error) => { mappingFailure = error; } };
}
const table = (r) => r.nodes('Table').find((node) => node.props.rowKey === 'resourceId');
const checkbox = (r) => r.nodes('Checkbox').find((node) => text(node) === '我已核对文件、字段和样例');
const generate = (r) => r.nodes('Button').find((node) => text(node).includes('生成所选时序样本'));
const mappingButton = (r, resource = csv) => {
  const actions = table(r).props.columns.find((column) => column.title === '操作').render(null, resource);
  return actions.props.children.find((node) => node?.props?.['aria-label'] === '配置字段映射');
};
const mappingDrawer = (r) => r.nodes('Drawer').find((node) => node.props.title === '整理 CSV 字段');
const importDrawer = (r) => r.nodes('Drawer').find((node) => node.props.title === '导入与样本生成');

test('默认能耗入口只列出站点日曲线，隐藏通用 CSV 配置与通用 JSON，仍可部分选择生成', async () => {
  const energy = (id) => ({ ...curve(id), metadata: { ...curve(id).metadata,
    datasetVersion: 'client-energy-v1', sourceTaskId: `energy-${id}` } });
  const { r, calls } = setup([energy('a'), energy('b'), { ...curve('generic'), metadata: { inputFormat: 'time-series-window-input-v2' } }, csv], { energyOnly: true });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('ArchiveImportPanel')[0].props.energyOnlyTimeSeries, true);
    assert.deepEqual(table(r).props.dataSource.map((row) => row.resourceId), ['a', 'b']);
    assert.equal(table(r).props.pagination.pageSize, 20);
    assert.equal(table(r).props.columns.some((column) => column.title === '操作'), false);
    assert.equal(r.nodes('Select').some((node) => ['时间列', '数值列', 'CSV 生成方式'].includes(node.props['aria-label'])), false);
    assert.ok(r.nodes('Text').some((node) => text(node).includes('一个站点一天的 24 小时能耗')));
    table(r).props.rowSelection.onChange(['a']); r.render();
    assert.equal(generate(r).props.disabled, false);
    generate(r).props.onClick(); await flushHooks();
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].body)), { tasks: [{ inputResourceId: 'a' }] });
  } finally { r.dispose(); }
});

test('时序可预览曲线，手动选两条即可生成，全选与半选保持同步并提示重复', async () => {
  const { r, calls, setCreated } = setup([curve('a'), curve('b'), curve('c'), csv]);
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(generate(r).props.disabled, true);
    assert.equal(table(r).props.rowSelection.getCheckboxProps(csv).disabled, true);
    const preview = table(r).props.expandable.expandedRowRender(curve('a'));
    const editor = preview.props.children.find((node) => node?.type === 'TimeSeriesWindowEditor');
    assert.equal(editor.props.path, '/projects/project/input-resources/a/time-series-preview');
    assert.equal(editor.props.readOnly, true);
    assert.equal(editor.props.previewOnly, true);
    table(r).props.rowSelection.onChange(['a', 'b']); r.render();
    assert.equal(generate(r).props.disabled, false);
    assert.equal(checkbox(r).props.checked, false);
    assert.equal(checkbox(r).props.indeterminate, true);
    checkbox(r).props.onChange({ target: { checked: true } }); r.render();
    assert.equal(checkbox(r).props.checked, true);
    assert.ok(text(generate(r)).includes('（3）'));
    checkbox(r).props.onChange({ target: { checked: false } }); r.render();
    assert.equal(generate(r).props.disabled, true);
    table(r).props.rowSelection.onChange(['b', 'a', 'csv', 'removed']); r.render();
    generate(r).props.onClick(); await flushHooks(); r.render();
    assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ path: '/projects/project/imports/batch/tasks',
      body: { tasks: [{ inputResourceId: 'a' }, { inputResourceId: 'b' }] } }]);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '已生成 2 个样本。'));
    setCreated(0);
    table(r).props.rowSelection.onChange(['a', 'b']); r.render();
    generate(r).props.onClick(); await flushHooks(); r.render();
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '所选时序已生成样本，本次未新增。'));
    r.props.busy = true; r.render();
    assert.equal(checkbox(r).props.disabled, true);
  } finally { r.dispose(); }
});
