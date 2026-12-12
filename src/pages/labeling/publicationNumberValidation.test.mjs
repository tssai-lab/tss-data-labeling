import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');

test('发布配置拒绝零、空值和越界数字，合法分包恢复后才可固定发布范围', async () => {
  const samples = Array.from({ length: 8 }, (_, i) => ({ sampleId: String(i), sourcePath: `${i}.png`, metadata: {} }));
  let selections = 0;
  const r = renderHooks(new URL('./ParallelPublish.tsx', import.meta.url), {
    project: { projectId: 'p', status: 'OPEN', taskType: 'IMAGE_CLASSIFICATION', specVersions: [] },
    samples, initialSelection: samples.map((sample) => sample.sampleId),
    version: { specVersionId: 'v', versionNo: 1 }, specVersions: [], reviews: [],
    onVersionChange() {}, refresh() {}, onExecutions() {}, onOpenExecution() {},
  }, {
    '@ant-design/icons': { ArrowLeftOutlined: 'ArrowLeftOutlined' },
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox',
      Input: Object.assign(() => {}, { Search: 'Search', TextArea: 'TextArea' }),
      InputNumber: 'InputNumber', Popover: 'Popover', Select: 'Select', Space: 'Space',
      Steps: 'Steps', Table: 'Table', Tag: 'Tag', Tooltip: 'Tooltip', Typography: { Text: 'Text' } },
    '@/services/labeling': { describeLabelingError: (error) => error.message, operationKey: () => 'key', labelingJson: async () => [] },
    '@/services/labelingOwner': { ownerApi: {
      agents: async () => [], select: async () => { selections++; return { selectionId: 'selection' }; },
    } },
    '@/services/nativeLabeling': { collectPages: async () => samples.map((sample) => ({ ...sample, reviewRevision: 0 })) },
    '@/services/publication': { publicationApi: { items: async () => samples } },
    './workspaceUi.less': { default: {} },
  });
  const button = (label) => r.nodes('Button').find((node) => text(node).includes(label));
  const number = (id) => r.nodes('InputNumber').find((node) => node.props.id === id);
  try {
    r.render(); await flushHooks(); r.render();
    button('下一步：配置任务').props.onClick(); r.render();
    for (const [id, values, valid] of [
      ['publish-package-size', [0, null, -1, 1001, 1.5], 5],
      ['publish-annotator-count', [0, null, -1, 11, 1.5], 2],
    ]) {
      for (const value of values) {
        // 数字控件可能不为越界输入触发 onChange，必须验证原始输入路径。
        number(id).props.onInput(value === null ? '' : String(value)); r.render();
        assert.equal(number(id).props.value, value);
        assert.equal(number(id).props.status, 'error');
        assert.equal(button('下一步：确认发布').props.disabled, true);
        button('下一步：确认发布').props.onClick(); await flushHooks(); r.render();
        assert.equal(selections, 0);
      }
      number(id).props.onChange(valid); r.render();
      assert.equal(button('下一步：确认发布').props.disabled, false);
    }
    const distribution = r.nodes('Table').find((node) => node.props.rowKey === 'number');
    assert.deepEqual(Array.from(distribution.props.dataSource, (row) => row.count), [5, 3]);
    button('下一步：确认发布').props.onClick(); await flushHooks(); r.render();
    assert.equal(selections, 1);
    assert.ok(button('确认发布'));
  } finally { r.dispose(); }
});
