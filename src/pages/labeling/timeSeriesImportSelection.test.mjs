import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
const curve = (id) => ({ resourceId: id, batchId: 'batch', sourcePath: `${id}.json`, mediaType: 'application/json',
  metadata: { inputFormat: 'time-series-window-input-v2', displayName: `站点 ${id}`, pointCount: 24, startTime: 1000, endTime: 2000 } });
const csv = { resourceId: 'csv', batchId: 'batch', sourcePath: 'readings.csv', mediaType: 'text/csv',
  metadata: { columns: ['station', 'time', 'value'], rowCount: 4 } };

function setup(resources, options = {}) {
  const calls = [];
  const errors = [];
  let mappingFailure;
  let refreshes = 0, changes = 0, created = 2;
  const r = renderHooks(new URL('./NativeDataPreparation.tsx', import.meta.url), {
    project: { projectId: 'project', status: 'DRAFT', taskType: 'TIME_SERIES', templateId: 'time-series-window', specVersions: [] },
    samples: [], resources, refresh: () => refreshes++, onMappingComplete: () => changes++, busy: false,
    generalTimeSeriesImport: !options.energyOnly,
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
  const { r, calls } = setup([energy('a'), energy('b'), curve('generic'), csv], { energyOnly: true });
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

test('普通时序 CSV 无需勾选核对框即可配置，映射后留在预览选择页等待勾选生成', async () => {
  const { r, calls, refreshes, changes } = setup([csv]);
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(checkbox(r).props.disabled, true);
    assert.equal(mappingButton(r).props.disabled, false);
    assert.equal(text(mappingButton(r)), '配置时间与数值列');
    assert.equal(mappingDrawer(r).props.open, false);
    const actions = table(r).props.columns.find((column) => column.title === '操作').render(null, csv);
    const buttons = actions.props.children.filter((node) => node?.type === 'Button');
    assert.equal(buttons.some((node) => text(node) === '每行一个样本'), false);
    buttons.find((node) => node.props['aria-label'] === '配置字段映射').props.onClick(); r.render();
    assert.equal(mappingDrawer(r).props.open, true);
    assert.equal(importDrawer(r).props.open, true);
    assert.equal(r.nodes('Button').find((node) => text(node) === '预览时序样本').props.disabled, true);
    r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.onChange('time');
    const valueColumn = r.nodes('Select').find((node) => node.props['aria-label'] === '数值列');
    assert.equal(valueColumn.props.mode, undefined);
    valueColumn.props.onChange('value');
    r.nodes('Select').find((node) => node.props['aria-label'] === '样本分组列').props.onChange(['station']);
    r.render();
    const preview = r.nodes('Button').find((node) => text(node) === '预览时序样本');
    assert.equal(preview.props.disabled, false);
    preview.props.onClick(); await flushHooks(); r.render();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/projects/project/input-resources/csv/task-mapping');
    assert.equal(calls[0].body.mode, 'timeseries');
    assert.deepEqual(Array.from(calls[0].body.channelColumns), ['value']);
    assert.equal(calls[0].body.timeUnit, 'ms');
    assert.equal(refreshes(), 1);
    assert.equal(changes(), 0);
    assert.equal(mappingDrawer(r).props.open, false);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '已生成 2 条待选曲线，请预览并勾选后再生成标注样本。'));
    mappingButton(r).props.onClick(); r.render();
    assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.value, 'time');
    assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '数值列').props.value, 'value');
    assert.deepEqual(Array.from(r.nodes('Select').find((node) => node.props['aria-label'] === '样本分组列').props.value), ['station']);
    mappingDrawer(r).props.onClose(); r.render();
    assert.equal(r.nodes('Drawer').find((node) => node.props.title === '导入与样本生成').props.open, true);
    r.props.resources = [csv, curve('a'), curve('b')]; r.render();
    assert.equal(generate(r).props.disabled, true);
    assert.equal(checkbox(r).props.checked, false);
    table(r).props.rowSelection.onChange(['b']); r.render();
    assert.equal(generate(r).props.disabled, false);
  } finally { r.dispose(); }
});

test('刷新后从 CSV 保存的配置恢复，文件之间的配置不串用', async () => {
  const savedCsv = { ...csv, contentSha256: 'source-hash', metadata: { ...csv.metadata, csvMapping: {
    sourceSha256: 'source-hash', previewResourceIds: ['a', 'b'], config: { timeColumn: 'time', channelColumns: ['value'],
      groupColumns: ['station'], timeType: 'timestamp', timezone: 'UTC', units: { value: 'kW' } },
  } } };
  const secondCsv = { ...csv, resourceId: 'second-csv', sourcePath: 'second.csv' };
  const { r } = setup([savedCsv, secondCsv, curve('a'), curve('b')]);
  try {
    r.render(); await flushHooks(); r.render();
    const select = (label) => r.nodes('Select').find((node) => node.props['aria-label'] === label);
    mappingButton(r, savedCsv).props.onClick(); r.render();
    assert.equal(select('时间列').props.value, 'time');
    assert.equal(select('数值列').props.value, 'value');
    assert.equal(select('时间类型').props.value, 'timestamp');
    assert.equal(select('日期时间所属时区').props.value, 'UTC');
    mappingDrawer(r).props.onClose(); r.render();
    mappingButton(r, secondCsv).props.onClick(); r.render();
    assert.equal(select('时间列').props.value, undefined);
    assert.equal(select('数值列').props.value, undefined);
    assert.equal(select('时间类型').props.value, 'number');
  } finally { r.dispose(); }
});

test('勾选已配置 CSV 选择全部关联曲线，支持半选和逐条取消且生成时不提交 CSV 编号', async () => {
  const configuredCsv = { ...csv, metadata: { ...csv.metadata, csvMapping: {
    config: { timeColumn: 'time', channelColumns: ['value'], timeType: 'number' },
    previewResourceIds: ['a', 'b', 'missing', 'foreign'], sourceSha256: '',
  } } };
  const { r, calls } = setup([configuredCsv, curve('a'), curve('b'), { ...curve('foreign'), batchId: 'other-batch' }]);
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(table(r).props.rowSelection.getCheckboxProps(configuredCsv).disabled, false);
    table(r).props.rowSelection.onChange(['csv']); r.render();
    assert.ok(text(generate(r)).includes('（2）'));
    assert.deepEqual(Array.from(table(r).props.rowSelection.selectedRowKeys), ['a', 'b', 'csv']);
    table(r).props.rowSelection.onChange(['a', 'csv']); r.render();
    assert.equal(table(r).props.rowSelection.getCheckboxProps(configuredCsv).indeterminate, true);
    assert.deepEqual(Array.from(table(r).props.rowSelection.selectedRowKeys), ['a']);
    table(r).props.rowSelection.onChange(['a', 'csv']); r.render();
    assert.equal(table(r).props.rowSelection.getCheckboxProps(configuredCsv).indeterminate, false);
    table(r).props.rowSelection.onChange(['a', 'b']); r.render();
    assert.equal(generate(r).props.disabled, true);
    table(r).props.rowSelection.onChange(['csv']); r.render();
    generate(r).props.onClick(); await flushHooks(); r.render();
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].body)), {
      tasks: [{ inputResourceId: 'a' }, { inputResourceId: 'b' }],
    });
  } finally { r.dispose(); }
});

test('关闭字段整理抽屉可取消放弃或返回导入列表，保留原曲线选择且不发送请求', async () => {
  let discard = false;
  const { r, calls } = setup([csv, curve('a')], { confirm: () => discard });
  try {
    r.render(); await flushHooks(); r.render();
    table(r).props.rowSelection.onChange(['a']); r.render();
    mappingButton(r).props.onClick(); r.render();
    r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.onChange('time'); r.render();
    mappingDrawer(r).props.onClose(); r.render();
    assert.equal(mappingDrawer(r).props.open, true);
    assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.value, 'time');
    discard = true;
    mappingDrawer(r).props.extra.props.onClick(); r.render();
    assert.equal(mappingDrawer(r).props.open, false);
    assert.equal(importDrawer(r).props.open, true);
    assert.deepEqual(Array.from(table(r).props.rowSelection.selectedRowKeys), ['a']);
    assert.equal(calls.length, 0);
  } finally { r.dispose(); }
});

test('整理失败时保留抽屉与字段配置，处理期间不能关闭', async () => {
  const { r, errors, refreshes, setMappingFailure } = setup([csv]);
  try {
    r.render(); await flushHooks(); r.render();
    mappingButton(r).props.onClick(); r.render();
    const select = (label) => r.nodes('Select').find((node) => node.props['aria-label'] === label);
    select('时间列').props.onChange('time');
    select('数值列').props.onChange('value'); r.render();
    r.props.busy = true; r.render();
    assert.equal(mappingDrawer(r).props.closable, false);
    assert.equal(mappingDrawer(r).props.maskClosable, false);
    assert.equal(mappingDrawer(r).props.keyboard, false);
    assert.equal(mappingDrawer(r).props.extra.props.disabled, true);
    mappingDrawer(r).props.onClose(); r.render();
    assert.equal(mappingDrawer(r).props.open, true);
    r.props.busy = false; r.render();
    setMappingFailure(new Error('同一分组存在重复时间'));
    r.nodes('Button').find((node) => text(node) === '预览时序样本').props.onClick(); await flushHooks(); r.render();
    assert.equal(errors[0].message, '同一分组存在重复时间');
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '同一分组存在重复时间'));
    assert.equal(mappingDrawer(r).props.open, true);
    assert.equal(importDrawer(r).props.open, true);
    assert.equal(select('时间列').props.value, 'time');
    assert.equal(select('数值列').props.value, 'value');
    assert.equal(refreshes(), 0);
  } finally { r.dispose(); }
});

test('已有曲线与新 CSV 混合时，未勾选或清空全选均不阻止字段配置', async () => {
  const { r, calls } = setup([csv, curve('a')]);
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(checkbox(r).props.checked, false);
    assert.equal(mappingButton(r).props.disabled, false);
    checkbox(r).props.onChange({ target: { checked: true } }); r.render();
    checkbox(r).props.onChange({ target: { checked: false } }); r.render();
    assert.equal(mappingButton(r).props.disabled, false);
    mappingButton(r).props.onClick(); r.render();
    r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.onChange('time');
    r.nodes('Select').find((node) => node.props['aria-label'] === '数值列').props.onChange('value');
    r.render();
    const preview = r.nodes('Button').find((node) => text(node) === '预览时序样本');
    assert.equal(preview.props.disabled, false);
    preview.props.onClick(); await flushHooks(); r.render();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].path.endsWith('/task-mapping'));
    assert.equal(generate(r).props.disabled, true);
  } finally { r.dispose(); }
});

test('时序统计累计曲线时间点，CSV 行数与列名单独说明', async () => {
  const { r } = setup([curve('a'), curve('b')]);
  try {
    r.render(); await flushHooks(); r.render();
    const summary = () => r.nodes('section').find((node) => node.props['aria-label'] === '解析统计');
    assert.ok(text(summary()).includes('48曲线时间点'));
    assert.ok(text(summary()).includes('曲线数据字段时间 · 数值'));
    assert.equal(text(summary()).includes('数据行'), false);
    assert.equal(r.nodes('Text').some((node) => text(node).includes('高级整理')), false);
    r.props.resources = [csv, curve('a')]; r.render();
    assert.ok(text(summary()).includes('24曲线时间点'));
    assert.ok(text(summary()).includes('CSV 列名station · time · value'));
    assert.ok(r.nodes('Text').some((node) => text(node).includes('1 个 CSV 文件、4 行数据')));
  } finally { r.dispose(); }
});

test('时序 CSV 的字段配置及曲线预览遵守只读和忙碌限制', async () => {
  const { r } = setup([csv]);
  try {
    r.render(); await flushHooks(); r.render();
    mappingButton(r).props.onClick(); r.render();
    r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.onChange('time');
    r.nodes('Select').find((node) => node.props['aria-label'] === '数值列').props.onChange('value');
    r.props.busy = true; r.render();
    assert.equal(mappingButton(r).props.disabled, true);
    assert.equal(r.nodes('Button').find((node) => text(node) === '预览时序样本').props.disabled, true);
    r.props.busy = false;
    r.props.project.status = 'ARCHIVED'; r.render();
    assert.equal(mappingButton(r).props.disabled, true);
    assert.equal(r.nodes('Button').find((node) => text(node) === '预览时序样本').props.disabled, true);
  } finally { r.dispose(); }
});

test('CSV 数值列清空或改为时间列后不能预览，日期时间配置保留时区', async () => {
  const { r, calls } = setup([csv]);
  try {
    r.render(); await flushHooks(); r.render();
    mappingButton(r).props.onClick(); r.render();
    const select = (label) => r.nodes('Select').find((node) => node.props['aria-label'] === label);
    const preview = () => r.nodes('Button').find((node) => text(node) === '预览时序样本');
    select('时间列').props.onChange('time');
    select('数值列').props.onChange('value'); r.render();
    assert.equal(preview().props.disabled, false);
    select('数值列').props.onChange(undefined); r.render();
    assert.equal(preview().props.disabled, true);
    select('数值列').props.onChange('value'); r.render();
    select('时间列').props.onChange('value'); r.render();
    assert.equal(select('数值列').props.value, undefined);
    assert.equal(preview().props.disabled, true);
    select('时间列').props.onChange('time');
    select('数值列').props.onChange('value');
    select('时间类型').props.onChange('timestamp'); r.render();
    assert.equal(select('日期时间所属时区').props.value, 'Asia/Shanghai');
    select('日期时间所属时区').props.onChange('UTC'); r.render();
    preview().props.onClick(); await flushHooks(); r.render();
    assert.equal(calls[0].body.timeType, 'timestamp');
    assert.equal(calls[0].body.timezone, 'UTC');
  } finally { r.dispose(); }
});
