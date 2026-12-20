import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');

test('手动选图即可生成，全选框同步选择状态且只提交当前选中的图片', async () => {
  const calls = [];
  let createdCount = 2;
  const resources = ['a', 'b', 'c'].map((resourceId) => ({
    resourceId, batchId: 'batch', sourcePath: `${resourceId}.png`, mediaType: 'image/png', metadata: {},
  }));
  resources.push({ resourceId: 'csv', batchId: 'batch', sourcePath: 'data.csv', mediaType: 'text/csv', metadata: {} });
  const r = renderHooks(new URL('./NativeDataPreparation.tsx', import.meta.url), {
    project: { projectId: 'project', status: 'DRAFT', taskType: 'IMAGE_CLASSIFICATION', specVersions: [] },
    samples: [], resources, refresh() {}, onMappingComplete() {}, busy: false,
    run: async (action) => action(),
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Drawer: 'Drawer',
      Form: Object.assign(() => {}, { Item: 'FormItem' }), Image: 'Image',
      Input: Object.assign(() => {}, { Search: 'Search' }), Select: 'Select', Space: 'Space', Spin: 'Spin', Table: 'Table',
      Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' } },
    '@/services/archiveImport.mjs': { imageImportAdapter: () => ({}) },
    '@/services/labeling': { describeLabelingError: (error) => error.message, labelingJson: async () => [], operationKey: () => 'key',
      post: async (path, body) => { calls.push({ path, body }); return { createdTaskCount: createdCount, mappedTaskCount: body.tasks.length }; } },
    '@/services/nativeLabeling': { categoryOf: () => 'Computer Vision', collectPages: async () => [] },
    './ArchiveImportPanel': { default: 'ArchiveImportPanel' },
    './SampleQuotaHint': { default: 'SampleQuotaHint' },
    './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    '@/utils/formatDateTime': { formatDisplayDateTime: String },
    './index.less': { default: {} },
  }, { window: { addEventListener() {}, removeEventListener() {} } });
  const generate = () => r.nodes('Button').find((node) => text(node).includes('生成所选图片样本'));
  const selectAll = () => r.nodes('Checkbox').find((node) => text(node) === '我已核对文件、字段和样例');
  const table = () => r.nodes('Table').find((node) => node.props.rowKey === 'resourceId');
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(generate().props.disabled, true);
    table().props.rowSelection.onChange(['a', 'b']); r.render();
    assert.equal(generate().props.disabled, false);
    assert.equal(selectAll().props.checked, false);
    assert.equal(selectAll().props.indeterminate, true);
    assert.ok(text(generate()).includes('（2）'));
    selectAll().props.onChange({ target: { checked: true } }); r.render();
    assert.equal(selectAll().props.checked, true);
    assert.equal(selectAll().props.indeterminate, false);
    assert.ok(text(generate()).includes('（3）'));
    selectAll().props.onChange({ target: { checked: false } }); r.render();
    assert.equal(generate().props.disabled, true);
    table().props.rowSelection.onChange(['b', 'a', 'csv', 'removed']); r.render();
    assert.ok(text(generate()).includes('（2）'));
    generate().props.onClick(); await flushHooks(); r.render();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, '/projects/project/imports/batch/tasks');
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].body)), {
      tasks: [{ data: { image: 'a.png' } }, { data: { image: 'b.png' } }],
    });
    assert.equal(generate().props.disabled, true);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '已生成 2 个样本。'));
    createdCount = 0;
    table().props.rowSelection.onChange(['a', 'b']); r.render();
    generate().props.onClick(); await flushHooks(); r.render();
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '所选图片已生成样本，本次未新增。'));
    createdCount = 1;
    table().props.rowSelection.onChange(['a', 'c']); r.render();
    generate().props.onClick(); await flushHooks(); r.render();
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '已生成 1 个样本，跳过 1 个已生成项。'));
    r.props.busy = true; r.render();
    assert.equal(selectAll().props.disabled, true);
    assert.equal(table().props.rowSelection.getCheckboxProps(resources[0]).disabled, true);
  } finally { r.dispose(); }
});
