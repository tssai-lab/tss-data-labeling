import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
const curve = (id) => ({ resourceId: id, batchId: 'batch', sourcePath: `${id}.json`, mediaType: 'application/json',
  metadata: { inputFormat: 'time-series-window-input-v2', displayName: `站点 ${id}`, pointCount: 24, startTime: 1000, endTime: 2000 } });
const csv = { resourceId: 'csv', batchId: 'batch', sourcePath: 'readings.csv', mediaType: 'text/csv',
  metadata: { columns: ['station', 'time', 'value'], rowCount: 4 } };

function setup(resources) {
  const calls = [];
  let refreshes = 0, changes = 0, created = 2;
  const r = renderHooks(new URL('./NativeDataPreparation.tsx', import.meta.url), {
    project: { projectId: 'project', status: 'DRAFT', taskType: 'TIME_SERIES', templateId: 'time-series-window', specVersions: [] },
    samples: [], resources, refresh: () => refreshes++, onMappingComplete: () => changes++, busy: false,
    run: async (action) => action(),
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Drawer: 'Drawer',
      Form: Object.assign(() => {}, { Item: 'FormItem' }), Image: 'Image',
      Input: Object.assign(() => {}, { Search: 'Search' }), Select: 'Select', Space: 'Space', Spin: 'Spin', Table: 'Table',
      Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' } },
    '@/services/archiveImport.mjs': { imageImportAdapter: () => ({}) },
    '@/services/labeling': { describeLabelingError: (error) => error.message, labelingJson: async () => [], operationKey: () => 'key',
      post: async (path, body) => {
        calls.push({ path, body });
        return path.endsWith('/task-mapping')
          ? { createdTaskCount: 0, mappedTaskCount: 2, previewTaskCount: 2 }
          : { createdTaskCount: created, mappedTaskCount: body.tasks.length };
      } },
    '@/services/nativeLabeling': { categoryOf: () => 'Time Series Analysis', collectPages: async () => [] },
    './ArchiveImportPanel': { default: 'ArchiveImportPanel' },
    './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    '@/utils/formatDateTime': { formatDisplayDateTime: String },
    './index.less': { default: {} },
  }, { window: { addEventListener() {}, removeEventListener() {}, confirm: () => true } });
  return { r, calls, refreshes: () => refreshes, changes: () => changes, setCreated: (value) => { created = value; } };
}
const table = (r) => r.nodes('Table').find((node) => node.props.rowKey === 'resourceId');
const checkbox = (r) => r.nodes('Checkbox').find((node) => text(node) === '我已核对文件、字段和样例');
const generate = (r) => r.nodes('Button').find((node) => text(node).includes('生成所选时序样本'));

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

test('普通时序 CSV 映射后留在预览选择页，不自动生成样本或跳转标注设置', async () => {
  const { r, calls, refreshes, changes } = setup([csv]);
  try {
    r.render(); await flushHooks(); r.render();
    checkbox(r).props.onChange({ target: { checked: true } }); r.render();
    const actions = table(r).props.columns.find((column) => column.title === '操作').render(null, csv);
    const buttons = actions.props.children.filter((node) => node?.type === 'Button');
    assert.equal(buttons.some((node) => text(node) === '每行一个样本'), false);
    buttons.find((node) => node.props['aria-label'] === '配置字段映射').props.onClick(); r.render();
    r.nodes('Select').find((node) => node.props['aria-label'] === '时间列').props.onChange('time');
    r.nodes('Select').find((node) => node.props['aria-label'] === '数值通道').props.onChange(['value']);
    r.nodes('Select').find((node) => node.props['aria-label'] === '样本分组列').props.onChange(['station']);
    r.render();
    const preview = r.nodes('Button').find((node) => text(node) === '预览时序样本');
    assert.equal(preview.props.disabled, false);
    preview.props.onClick(); await flushHooks(); r.render();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/projects/project/input-resources/csv/task-mapping');
    assert.equal(calls[0].body.mode, 'timeseries');
    assert.equal(refreshes(), 1);
    assert.equal(changes(), 0);
    assert.equal(r.nodes('Drawer').find((node) => node.props.title === '导入与样本生成').props.open, true);
    r.props.resources = [csv, curve('a'), curve('b')]; r.render();
    assert.equal(generate(r).props.disabled, true);
    assert.equal(checkbox(r).props.checked, false);
    table(r).props.rowSelection.onChange(['b']); r.render();
    assert.equal(generate(r).props.disabled, false);
  } finally { r.dispose(); }
});
