import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
function nodes(tree, type) {
  if (!tree || typeof tree !== 'object') return [];
  return [...(tree.type === type ? [tree] : []), ...(tree.props?.children || []).flatMap((child) => nodes(child, type))];
}

for (const taskType of ['STRUCTURED', 'SEMI_STRUCTURED']) {
  test(`${taskType} 先预览记录并按选择生成，原文件不可选，支持跨页选择和重复提示`, async () => {
    const structured = taskType === 'STRUCTURED';
    const inputFormat = structured ? 'structured-record-input-v1' : 'semi-structured-document-input-v1';
    const records = ['a', 'b', 'c'].map((id, index) => ({ resourceId: id, batchId: 'batch', sourcePath: `records#row-${index + 1}`,
      mediaType: 'application/json', metadata: { inputFormat, sourcePath: 'records', sourceRow: index + 1, sheet: 'Sheet1',
        columns: structured ? ['id', 'amount', 'enabled', 'note'] : undefined,
        record: { id, amount: 0, enabled: false, note: null }, raw: structured ? undefined : '{ "id": "a" }' } }));
    const original = { resourceId: 'original', batchId: 'batch', sourcePath: 'records', mediaType: 'application/octet-stream',
      metadata: { inputFormat: 'original-record-file-v1' } };
    const calls = [];
    let created = 2;
    const r = renderHooks(new URL('./NativeDataPreparation.tsx', import.meta.url), {
      project: { projectId: 'project', status: 'DRAFT', taskType, specVersions: [] },
      samples: [], resources: [original, ...records], refresh() {}, onMappingComplete() {}, busy: false,
      run: async (action) => action(),
    }, {
      antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Drawer: 'Drawer',
        Form: Object.assign(() => {}, { Item: 'FormItem' }), Image: 'Image',
        Input: Object.assign(() => {}, { Search: 'Search' }), Select: 'Select', Space: 'Space', Spin: 'Spin', Table: 'Table',
        Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' } },
      '@/services/archiveImport.mjs': { imageImportAdapter: () => ({}) },
      '@/services/labeling': { describeLabelingError: (error) => error.message, labelingJson: async () => [], operationKey: () => 'key',
        post: async (path, body) => { calls.push({ path, body }); return { createdTaskCount: created, mappedTaskCount: body.tasks.length }; } },
      '@/services/nativeLabeling': { categoryOf: () => structured ? 'Structured Data' : 'Semi-structured Data', collectPages: async () => [] },
      './ArchiveImportPanel': { default: 'ArchiveImportPanel' }, './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
      './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
      '@/utils/formatDateTime': { formatDisplayDateTime: String }, './index.less': { default: {} },
    }, { window: { addEventListener() {}, removeEventListener() {} } });
    const generate = () => r.nodes('Button').find((node) => text(node).includes('生成所选记录样本'));
    const checkbox = () => r.nodes('Checkbox').find((node) => text(node) === '我已核对文件、字段和样例');
    const table = () => r.nodes('Table').find((node) => node.props.rowKey === 'resourceId');
    try {
      r.render(); await flushHooks(); r.render();
      assert.equal(calls.length, 0);
      assert.equal(generate().props.disabled, true);
      assert.equal(table().props.rowSelection.getCheckboxProps(original).disabled, true);
      assert.equal(table().props.rowSelection.preserveSelectedRowKeys, true);
      assert.equal(table().props.pagination.defaultPageSize, 20);
      const preview = table().props.expandable.expandedRowRender(records[0]);
      if (structured) {
        const parsed = nodes(preview, 'Table')[0];
        assert.deepEqual(JSON.parse(JSON.stringify(parsed.props.dataSource)), [records[0].metadata.record]);
        const render = parsed.props.columns[0].render;
        assert.equal(render(0), '0'); assert.equal(render(false), 'false'); assert.equal(render(null), 'null');
      } else {
        assert.ok(nodes(preview, 'pre').some((node) => text(node).includes('"enabled": false')));
        assert.ok(nodes(preview, 'pre').some((node) => text(node) === records[0].metadata.raw));
      }
      const sourceColumn = table().props.columns.find((column) => column.title === '来源行 / 记录序号');
      assert.equal(sourceColumn.render(null, records[0]), 1);
      table().props.rowSelection.onChange(['a', 'b']); r.render();
      assert.equal(generate().props.disabled, false);
      assert.equal(checkbox().props.checked, false);
      assert.equal(checkbox().props.indeterminate, true);
      checkbox().props.onChange({ target: { checked: true } }); r.render();
      assert.equal(checkbox().props.checked, true);
      assert.ok(text(generate()).includes('（3）'));
      table().props.rowSelection.onChange(['b', 'a', 'original', 'missing']); r.render();
      generate().props.onClick(); await flushHooks(); r.render();
      assert.deepEqual(JSON.parse(JSON.stringify(calls)), [{ path: '/projects/project/imports/batch/tasks',
        body: { tasks: [{ inputResourceId: 'a' }, { inputResourceId: 'b' }] } }]);
      assert.ok(r.nodes('Alert').some((node) => node.props.message === '已生成 2 个样本。'));
      created = 0;
      table().props.rowSelection.onChange(['a', 'b']); r.render();
      generate().props.onClick(); await flushHooks(); r.render();
      assert.ok(r.nodes('Alert').some((node) => node.props.message === '所选记录已生成样本，本次未新增。'));
      r.props.project.status = 'ARCHIVED'; r.render();
      assert.equal(generate().props.disabled, true);
      assert.equal(checkbox().props.disabled, true);
    } finally { r.dispose(); }
  });
}
