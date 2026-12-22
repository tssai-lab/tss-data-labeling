import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
const start = Date.parse('2026-10-01T00:00:00+08:00');
const hour = 3_600_000;

function setup(options = {}) {
  const writes = [];
  let id = 0;
  let guard;
  const runtime = renderHooks(new URL('./TimeSeriesWindowEditor.tsx', import.meta.url), {
    path: '/energy', resultSchemaVersion: '1.0.0', labels: [{ id: 'normal', name: '正常' }],
    onSave: async (result, done) => writes.push({ result, done }), onGuard: (value) => { guard = value; }, ...options,
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Empty: 'Empty', Select: 'Select',
      Space: 'Space', Spin: 'Spin', Tag: 'Tag', Input: { TextArea: 'TextArea' }, InputNumber: 'InputNumber',
      Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    './EnergyReferencePanel': { default: 'EnergyReferencePanel' },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
    '@/services/annotationId.mjs': { annotationId: () => `window-${++id}` },
    '@/services/labeling': { describeLabelingError: (error) => error.message,
      labelingJson: async () => ({ stationKey: 'ST-test', dateLocal: '2026-10-01', dayEnd: start + 24 * hour,
        series: { time: Array.from({ length: 24 }, (_, index) => start + index * hour), value: Array(24).fill(0) } }) },
  }, { window: { confirm: () => false } });
  return { runtime, writes, guard: () => guard() };
}

test('全天覆盖次日零点，说明与置信度一起保存，单点异常可以独立添加', async () => {
  const { runtime: r, writes } = setup();
  try {
    r.render(); await flushHooks(); r.render();
    const button = (name) => r.nodes('Button').find((node) => text(node) === name);
    button('选择全天').props.onClick(); r.render();
    button('添加窗口').props.onClick(); r.render();
    r.nodes('Select').find((node) => node.props['aria-label'] === '标注范围类型').props.onChange('POINT'); r.render();
    let captured = false;
    const currentTarget = { getBoundingClientRect: () => ({ left: 0, width: 900, height: 340 }),
      setPointerCapture: () => { captured = true; }, hasPointerCapture: () => captured,
      releasePointerCapture: () => { captured = false; } };
    const event = { pointerId: 1, button: 0, isPrimary: true, clientX: 68 + 18 / 24 * 808, currentTarget };
    r.nodes('svg')[0].props.onPointerDown(event); r.render();
    r.nodes('svg')[0].props.onPointerUp(event); r.render();
    assert.equal(button('添加窗口').props.disabled, false);
    button('添加窗口').props.onClick(); r.render();
    r.nodes('TextArea')[0].props.onChange({ target: { value: '当天和18时的判定依据' } });
    r.nodes('InputNumber')[0].props.onChange(.8); r.render();
    button('标注完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.equal(writes.length, 1);
    const saved = JSON.parse(JSON.stringify(writes[0]));
    assert.equal(saved.done, true);
    assert.equal(saved.result.windows[0].kind, 'DAY');
    assert.equal(saved.result.windows[0].endTime, start + 24 * hour);
    assert.equal(saved.result.windows[1].kind, 'POINT');
    assert.equal(saved.result.windows[1].startTime, start + 18 * hour);
    assert.equal(saved.result.windows[1].endTime, start + 18 * hour);
    assert.equal(saved.result.notes, '当天和18时的判定依据');
    assert.equal(saved.result.confidence, .8);
  } finally { r.dispose(); }
});

test('只修改说明也触发未保存保护，已有整日标签不能重复添加', async () => {
  const { runtime: r, writes, guard } = setup({ result: { schemaVersion: '1.0.0',
    windows: [{ id: 'daily', kind: 'DAY', startTime: start, endTime: start + 24 * hour, labelId: 'normal' }] } });
  try {
    r.render(); await flushHooks(); r.render();
    r.nodes('TextArea')[0].props.onChange({ target: { value: '尚未保存的说明' } }); r.render();
    assert.equal(guard(), false);
    const button = (name) => r.nodes('Button').find((node) => text(node) === name);
    button('选择全天').props.onClick(); r.render();
    button('添加窗口').props.onClick(); r.render();
    assert.ok(r.nodes('Alert').some((node) => /整日主标签/.test(node.props.message)));
    button('保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.equal(writes[0].result.windows.length, 1);
    assert.equal(writes[0].done, false);
  } finally { r.dispose(); }
});

test('AI建议保留说明与置信度，拒绝23小时整日和次日零点的单点', async () => {
  let editor;
  const { runtime: r, writes } = setup({ renderAssistant: (content, value) => { editor = value; return content; } });
  const result = { schemaVersion: '1.0.0', notes: '数值参考需要业务确认', confidence: .7,
    windows: [{ id: 'prediction', kind: 'DAY', startTime: start, endTime: start + 24 * hour, labelId: 'normal' }] };
  try {
    r.render(); await flushHooks(); r.render();
    assert.throws(() => editor.prepareSuggestion({ ...result,
      windows: [{ ...result.windows[0], endTime: start + 23 * hour }] }), /边界/);
    assert.throws(() => editor.prepareSuggestion({ ...result,
      windows: [...result.windows, { id: 'bad', kind: 'POINT', startTime: start + 24 * hour, endTime: start + 24 * hour, labelId: 'normal' }] }), /边界/);
    editor.prepareSuggestion(result).apply(); r.render();
    r.nodes('Button').find((node) => text(node) === '保存草稿').props.onClick();
    await flushHooks(); r.render();
    assert.equal(writes[0].result.notes, result.notes);
    assert.equal(writes[0].result.confidence, .7);
    assert.equal(writes[0].result.windows[0].kind, 'DAY');
  } finally { r.dispose(); }
});
