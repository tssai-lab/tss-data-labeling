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
    './InstructionNote': { default: 'InstructionNote' },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
    '@/services/annotationId.mjs': { annotationId: () => `window-${++id}` },
    '@/services/labeling': { describeLabelingError: (error) => error.message,
      labelingJson: async () => ({ stationKey: 'ST-test', dateLocal: '2026-10-01', dayEnd: start + 24 * hour,
        series: { time: Array.from({ length: 24 }, (_, index) => start + index * hour), value: Array(24).fill(0) } }) },
  }, { window: { confirm: () => false } });
  return { runtime, writes, guard: () => guard() };
}

test('人工标注不填写或提交置信度，全天与单点异常和说明正常保存', async () => {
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
    assert.equal(r.nodes('InputNumber').length, 0); r.render();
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
    assert.equal(Object.hasOwn(saved.result, 'confidence'), false);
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

test('AI建议仍校验模型置信度，人工采纳后只保存标注与说明', async () => {
  let editor;
  const { runtime: r, writes } = setup({ renderAssistant: (content, value) => { editor = value; return content; } });
  const result = { schemaVersion: '1.0.0', notes: '数值参考需要业务确认', confidence: .7,
    windows: [{ id: 'prediction', kind: 'DAY', startTime: start, endTime: start + 24 * hour, labelId: 'normal' }] };
  try {
    r.render(); await flushHooks(); r.render();
    const { confidence, ...withoutConfidence } = result;
    assert.throws(() => editor.prepareSuggestion(withoutConfidence), /置信度/);
    assert.throws(() => editor.prepareSuggestion({ ...result, confidence: 1.1 }), /置信度/);
    assert.throws(() => editor.prepareSuggestion({ ...result,
      windows: [{ ...result.windows[0], endTime: start + 23 * hour }] }), /边界/);
    assert.throws(() => editor.prepareSuggestion({ ...result,
      windows: [...result.windows, { id: 'bad', kind: 'POINT', startTime: start + 24 * hour, endTime: start + 24 * hour, labelId: 'normal' }] }), /边界/);
    editor.prepareSuggestion(result).apply(); r.render();
    r.nodes('Button').find((node) => text(node) === '保存草稿').props.onClick();
    await flushHooks(); r.render();
    assert.equal(writes[0].result.notes, result.notes);
    assert.equal(Object.hasOwn(writes[0].result, 'confidence'), false);
    assert.equal(writes[0].result.windows[0].kind, 'DAY');
  } finally { r.dispose(); }
});

for (const kind of ['POINT', 'INTERVAL']) {
  test(`仅有${kind}的AI建议可采纳并完成，不要求整日主标签`, async () => {
    let editor;
    const { runtime: r, writes } = setup({ renderAssistant: (content, value) => { editor = value; return content; } });
    try {
      r.render(); await flushHooks(); r.render();
      const result = { schemaVersion: '1.0.0', notes: '仅确认该时段的标注', confidence: .8,
        windows: [{ id: 'event', kind, startTime: start + 6 * hour,
          endTime: start + (kind === 'POINT' ? 6 : 9) * hour, labelId: 'normal' }] };
      editor.prepareSuggestion(result).apply(); r.render();
      r.nodes('Button').find((node) => text(node) === '标注完成并保存').props.onClick();
      await flushHooks(); r.render();
      assert.equal(writes.length, 1);
      assert.equal(writes[0].done, true);
      assert.equal(writes[0].result.windows[0].kind, kind);
      assert.equal(Object.hasOwn(writes[0].result, 'confidence'), false);
    } finally { r.dispose(); }
  });
}

test('人工重新保存旧结果不沿用隐藏的置信度，判定说明仍为必填', async () => {
  const { runtime: r, writes } = setup({ result: { schemaVersion: '1.0.0', confidence: .8,
    windows: [{ id: 'daily', kind: 'DAY', startTime: start, endTime: start + 24 * hour, labelId: 'normal' }] } });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('InputNumber').length, 0);
    const done = () => r.nodes('Button').find((node) => text(node) === '标注完成并保存');
    done().props.onClick(); await flushHooks(); r.render();
    assert.equal(writes.length, 0);
    assert.ok(r.nodes('Alert').some((node) => /填写判定说明/.test(node.props.message)));
    r.nodes('TextArea')[0].props.onChange({ target: { value: '根据当天曲线人工核对' } }); r.render();
    done().props.onClick(); await flushHooks(); r.render();
    assert.equal(writes.length, 1);
    assert.equal(writes[0].done, true);
    assert.equal(Object.hasOwn(writes[0].result, 'confidence'), false);
  } finally { r.dispose(); }
});
