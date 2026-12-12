import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) =>
  typeof child === 'object' ? text(child) : child).join('');
const existingWindow = { id: 'old-window', startTime: 0, endTime: 2000, labelId: 'normal' };

function setup(options = {}) {
  const saved = [];
  const r = renderHooks(new URL('./TimeSeriesWindowEditor.tsx', import.meta.url), {
    path: '/preview', labels: [{ id: 'normal', name: '正常' }],
    onSave: async (value, done) => saved.push({ value, done }), ...options,
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Empty: 'Empty', Select: 'Select',
      Space: 'Space', Spin: 'Spin', Tag: 'Tag', Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    '@/services/annotationId.mjs': { annotationId: () => 'new-window' },
    '@/services/labeling': {
      describeLabelingError: (error) => error.message,
      labelingJson: async () => ({ meta: { displayName: '站点 A' },
        series: { time: [0, 1000, 2000], value: [0, 5.5, null] } }),
    },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
  }, { window: { confirm: () => true } });
  return { r, saved };
}

test('导入预览仅显示曲线和时间，不显示标签、窗口列表、空窗口提示或保存操作', async () => {
  const { r, saved } = setup({ previewOnly: true, result: { windows: [existingWindow] } });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('polyline').length, 1);
    assert.ok(r.nodes('Tag').some((node) => text(node) === '3 个时间点'));
    assert.equal(r.nodes('Text').length, 0);
    assert.equal(r.nodes('Select').length, 0);
    assert.equal(r.nodes('Button').length, 0);
    assert.equal(r.nodes('Empty').length, 0);
    assert.equal(r.nodes('rect').length, 0);
    const [curve] = r.nodes('svg');
    assert.equal(curve.props['aria-label'], '时序曲线预览');
    assert.equal(curve.props.onPointerDown, undefined);
    assert.equal(curve.props.onPointerUp, undefined);
    assert.equal(saved.length, 0);
  } finally { r.dispose(); }
});

test('核查只读视图继续显示已有标注区间和标签，不允许修改或保存', async () => {
  const { r } = setup({ readOnly: true, result: { windows: [existingWindow] } });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('rect').length, 1);
    assert.ok(r.nodes('Tag').some((node) => text(node) === '正常'));
    assert.equal(r.nodes('svg')[0].props.onPointerDown, undefined);
    assert.equal(r.nodes('Select')[0].props.disabled, true);
    assert.equal(r.nodes('Button').some((node) => text(node).includes('保存')), false);
    assert.equal(r.nodes('Button').some((node) => text(node) === '删除'), false);
  } finally { r.dispose(); }
});

test('正式标注仍可拖选、添加窗口、保存草稿并标记完成', async () => {
  const { r, saved } = setup();
  try {
    r.render(); await flushHooks(); r.render();
    const button = (label) => r.nodes('Button').find((node) => text(node) === label);
    assert.equal(r.nodes('Select')[0].props.disabled, false);
    assert.equal(button('标注完成并保存').props.disabled, true);
    const [curve] = r.nodes('svg');
    const currentTarget = { getBoundingClientRect: () => ({ left: 0, width: 800 }), setPointerCapture() {} };
    curve.props.onPointerDown({ currentTarget, pointerId: 1, clientX: 36 });
    curve.props.onPointerUp({ currentTarget, clientX: 764 }); r.render();
    assert.equal(button('添加窗口').props.disabled, false);
    button('添加窗口').props.onClick(); r.render();
    assert.equal(r.nodes('rect').length, 1);
    button('保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.equal(saved[0].done, false);
    assert.deepEqual(JSON.parse(JSON.stringify(saved[0].value.windows)), [
      { ...existingWindow, id: 'new-window' },
    ]);
    button('标注完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.equal(saved[1].done, true);
  } finally { r.dispose(); }
});
