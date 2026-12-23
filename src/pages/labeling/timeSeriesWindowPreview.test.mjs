import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) =>
  typeof child === 'object' ? text(child) : child).join('');
function pointer(width = 900, left = 0) {
  let captured = false;
  const currentTarget = {
    getBoundingClientRect: () => ({ left, width, height: width * 340 / 900 }),
    setPointerCapture() { captured = true; },
    hasPointerCapture() { return captured; },
    releasePointerCapture() { captured = false; },
  };
  return (x, attributes = {}) => ({ currentTarget, pointerId: 1, button: 0, isPrimary: true,
    clientX: left + x * width / 900, ...attributes });
}
const energyStart = Date.parse('2026-09-26T00:00:00+08:00');
const hour = 3_600_000;
const energyData = {
  stationKey: 'ST-0400', dateLocal: '2026-09-26',
  series: {
    time: Array.from({ length: 24 }, (_, index) => energyStart + index * hour),
    value: Array.from({ length: 24 }, (_, index) => index === 8 ? null : index === 9 ? -2.5 : index),
  },
};
const existingWindow = { id: 'old-window', startTime: energyStart, endTime: energyStart + 3 * hour, labelId: 'normal', kind: 'INTERVAL' };

function setup(options = {}, data = {}, confirm = () => true) {
  const saved = [];
  const r = renderHooks(new URL('./TimeSeriesWindowEditor.tsx', import.meta.url), {
    path: '/preview', labels: [{ id: 'normal', name: '正常' }],
    onSave: async (value, done) => saved.push({ value, done }), ...options,
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Empty: 'Empty', Select: 'Select', Input: { TextArea: 'TextArea' }, InputNumber: 'InputNumber',
      Space: 'Space', Spin: 'Spin', Tag: 'Tag', Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    '@/services/annotationId.mjs': { annotationId: () => 'new-window' },
    '@/services/labeling': {
      describeLabelingError: (error) => error.message,
      labelingJson: async () => ({ meta: { displayName: '站点 A' },
        ...energyData, ...data }),
    },
    './EnergyReferencePanel': { default: () => null },
    './InstructionNote': { default: 'InstructionNote' },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
  }, { window: { confirm } });
  return { r, saved };
}

test('导入预览仅显示曲线和时间，不显示标签、窗口列表、空窗口提示或保存操作', async () => {
  const { r, saved } = setup({ previewOnly: true, result: { windows: [existingWindow] } });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('polyline').length, 2);
    assert.ok(r.nodes('Tag').some((node) => text(node) === '24 个时间点'));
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
    const event = pointer();
    curve.props.onPointerDown(event(68));
    curve.props.onPointerUp(event(hourX(3))); r.render();
    assert.equal(button('添加窗口').props.disabled, false);
    button('添加窗口').props.onClick(); r.render();
    assert.equal(r.nodes('rect').filter((node) => node.props['aria-label'] === '已添加标注区间').length, 1);
    button('保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.equal(saved[0].done, false);
    assert.deepEqual(JSON.parse(JSON.stringify(saved[0].value.windows)), [
      { ...existingWindow, id: 'new-window' },
    ]);
    r.nodes('Select')[0].props.onChange('DAY'); r.render();
    button('添加窗口').props.onClick(); r.render();
    r.nodes('TextArea')[0].props.onChange({ target: { value: '日主标签判定依据' } });
    assert.equal(r.nodes('InputNumber').length, 0); r.render();
    button('标注完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.equal(saved[1].done, true);
  } finally { r.dispose(); }
});

const groups = (r, label) => r.nodes('g').filter((node) => node.props['aria-label'] === label);
const selection = (r) => r.nodes('rect').find((node) => node.props['aria-label'] === '当前选区');
const rangeText = (r) => text(r.nodes('div').find((node) => node.props['aria-label'] === '选区时间范围'));
const hourX = (index) => 68 + index / 24 * 808;

for (const mode of [{ previewOnly: true }, { readOnly: true }]) {
  test(`${mode.previewOnly ? '导入' : '配置只读'}预览显示北京时间和能耗刻度，悬停可查看零值、负值和缺测`, async () => {
    const { r, saved } = setup(mode, energyData);
    try {
      r.render(); await flushHooks(); r.render();
      const ticks = groups(r, '时间刻度').map(text);
      assert.equal(ticks[0], '09/26 00:00');
      assert.ok(ticks.includes('09/26 03:00'));
      assert.equal(ticks.at(-1), '09/27 00:00');
      assert.equal(groups(r, '数值刻度').length, 5);
      assert.ok(r.nodes('text').some((node) => text(node) === '能耗（kWh）'));
      assert.equal(r.nodes('circle').filter((node) => node.props['aria-label']?.startsWith('时间点 ')).length, 23);
      assert.equal(r.nodes('polyline').length, 2);
      const [curve] = r.nodes('svg');
      const event = pointer(640, 123);
      curve.props.onPointerMove(event(hourX(0))); r.render();
      assert.match(text(groups(r, '时间点详情')[0]), /2026\/09\/26 00:00:00.*能耗：0 kWh/);
      r.nodes('svg')[0].props.onPointerMove(event(hourX(8))); r.render();
      assert.match(text(groups(r, '时间点详情')[0]), /08:00:00.*缺测/);
      r.nodes('svg')[0].props.onPointerMove(event(hourX(9))); r.render();
      assert.match(text(groups(r, '时间点详情')[0]), /09:00:00.*能耗：-2.5 kWh/);
      r.nodes('svg')[0].props.onPointerLeave(); r.render();
      assert.equal(groups(r, '时间点详情').length, 0);
      assert.equal(selection(r), undefined);
      assert.equal(r.nodes('svg')[0].props.onPointerDown, undefined);
      assert.equal(r.nodes('svg')[0].props.onPointerCancel, undefined);
      assert.equal(saved.length, 0);
    } finally { r.dispose(); }
  });
}

for (const [from, to] of [[3, 10], [10, 3]]) {
  test(`从 ${from} 点拖到 ${to} 点时实时更新范围，松开后可保存吸附到小时的标注`, async () => {
    const { r, saved } = setup({}, energyData);
    try {
      r.render(); await flushHooks(); r.render();
      const event = pointer(1200, 240);
      const svg = () => r.nodes('svg')[0];
      const button = (label) => r.nodes('Button').find((node) => text(node) === label);
      svg().props.onPointerDown(event(hourX(from))); r.render();
      assert.match(rangeText(r), /正在选择/);
      svg().props.onPointerMove(event(hourX(to) + 2)); r.render();
      assert.match(rangeText(r), /03:00:00.*10:00:00/);
      assert.ok(Math.abs(selection(r).props.width - 808 * 7 / 24) < .001);
      assert.equal(button('添加窗口').props.disabled, true);
      assert.equal(button('保存草稿').props.disabled, true);
      assert.equal(saved.length, 0);
      svg().props.onPointerUp(event(hourX(to) + 2)); r.render();
      assert.match(rangeText(r), /已选时间范围/);
      assert.equal(button('添加窗口').props.disabled, false);
      button('添加窗口').props.onClick(); r.render();
      assert.equal(selection(r), undefined);
      button('保存草稿').props.onClick(); await flushHooks(); r.render();
      assert.equal(saved[0].value.windows[0].startTime, energyStart + 3 * hour);
      assert.equal(saved[0].value.windows[0].endTime, energyStart + 10 * hour);
      assert.equal(saved[0].done, false);
      button('标注完成并保存').props.onClick(); await flushHooks(); r.render();
      assert.equal(saved.length, 1);
      assert.ok(r.nodes('Alert').some((node) => String(node.props.message).includes('填写判定说明')));
      r.nodes('TextArea')[0].props.onChange({ target: { value: '仅标注该异常区间' } }); r.render();
      button('标注完成并保存').props.onClick(); await flushHooks(); r.render();
      assert.equal(saved.length, 2);
      assert.equal(saved[1].done, true);
      assert.equal(saved[1].value.windows[0].kind, 'INTERVAL');
    } finally { r.dispose(); }
  });
}

test('取消拖动或丢失指针捕获恢复原选区，其他指针不改变范围，越界拖选限制在样本首尾', async () => {
  const { r } = setup({}, energyData);
  try {
    r.render(); await flushHooks(); r.render();
    const svg = () => r.nodes('svg')[0];
    const event = pointer();
    svg().props.onPointerDown(event(hourX(3))); r.render();
    svg().props.onPointerUp(event(hourX(6))); r.render();
    const original = rangeText(r);
    for (const cancel of ['onPointerCancel', 'onLostPointerCapture']) {
      svg().props.onPointerDown(event(hourX(12))); r.render();
      svg().props.onPointerMove(event(hourX(18))); r.render();
      assert.match(rangeText(r), /12:00:00.*18:00:00/);
      svg().props[cancel](event(hourX(18))); r.render();
      assert.equal(rangeText(r), original);
    }
    svg().props.onPointerDown(event(hourX(0))); r.render();
    svg().props.onPointerMove(event(hourX(10), { pointerId: 2 })); r.render();
    assert.match(rangeText(r), /00:00:00.*00:00:00/);
    svg().props.onPointerUp(event(hourX(10), { pointerId: 2 })); r.render();
    assert.match(rangeText(r), /正在选择/);
    svg().props.onPointerMove(event(2000)); r.render();
    assert.match(rangeText(r), /00:00:00.*00:00:00/);
    svg().props.onPointerUp(event(2000)); r.render();
    assert.match(rangeText(r), /已选时间范围/);
    svg().props.onLostPointerCapture(event(2000)); r.render();
    assert.match(rangeText(r), /00:00:00.*00:00:00/);
    svg().props.onPointerDown(event(hourX(0), { button: 2 })); r.render();
    assert.match(rangeText(r), /已选时间范围/);
  } finally { r.dispose(); }
});

test('单击同一时间点不能添加，切换样本后清除旧选区和悬停提示', async () => {
  const { r } = setup({}, energyData);
  try {
    r.render(); await flushHooks(); r.render();
    const event = pointer();
    r.nodes('svg')[0].props.onPointerDown(event(hourX(5))); r.render();
    r.nodes('svg')[0].props.onPointerUp(event(hourX(5))); r.render();
    assert.match(rangeText(r), /请拖动到另一个时间点/);
    assert.equal(r.nodes('Button').find((node) => text(node) === '添加窗口').props.disabled, true);
    r.props.path = '/next-sample';
    r.render(); await flushHooks(); r.render();
    assert.equal(selection(r), undefined);
    assert.equal(groups(r, '时间点详情').length, 0);
  } finally { r.dispose(); }
});



test('仍按允许空结果规则控制完成按钮', async () => {
  const { r, saved } = setup();
  try {
    r.render(); await flushHooks(); r.render();
    const complete = () => r.nodes('Button').find((node) => text(node) === '标注完成并保存');
    assert.equal(complete().props.disabled, true);
    r.props.allowEmpty = true; r.render();
    assert.equal(complete().props.disabled, false);
    r.nodes('TextArea')[0].props.onChange({ target: { value: '允许空结果验收' } });
    assert.equal(r.nodes('InputNumber').length, 0); r.render();
    complete().props.onClick(); await flushHooks(); r.render();
    assert.equal(saved[0].done, true);
    assert.equal(saved[0].value.windows.length, 0);
  } finally { r.dispose(); }
});


test('已保存草稿后再次添加窗口，离开检查立即读取新修改，取消保留且保存后解除拦截', async () => {
  let guard = () => true;
  let permit = false;
  const prompts = [];
  const { r, saved } = setup({
    result: { schemaVersion: '1.0.0', windows: [existingWindow] },
    onGuard: (next) => { guard = next; },
  }, {}, (message) => { prompts.push(message); return permit; });
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(guard(), true);
    const event = pointer();
    r.nodes('svg')[0].props.onPointerDown(event(68));
    r.nodes('svg')[0].props.onPointerUp(event(hourX(3))); r.render();
    r.nodes('Button').find((node) => text(node) === '添加窗口').props.onClick();
    assert.equal(guard(), false, '添加后不等待下一次渲染，也必须阻止离开');
    assert.match(prompts.at(-1), /尚未保存/);
    r.render();
    assert.equal(r.nodes('rect').filter((node) => node.props['aria-label'] === '已添加标注区间').length, 2);
    assert.equal(guard(), false);
    permit = true;
    assert.equal(guard(), true);
    permit = false;
    const save = r.nodes('Button').find((node) => text(node) === '保存草稿');
    save.props.onClick();
    assert.equal(guard(), false, '保存中禁止离开');
    await flushHooks(); r.render();
    assert.equal(saved[0].value.windows.length, 2);
    assert.equal(guard(), true, '保存成功后允许直接切换');
    r.nodes('Button').find((node) => text(node) === '删除').props.onClick();
    assert.equal(guard(), false, '删除窗口后立即重新拦截');
  } finally { r.dispose(); }
});


test('保存失败后仍提示未保存修改，保存进行中不允许重复写入或离开', async () => {
  let guard = () => true;
  let writes = 0;
  const prompts = [];
  const { r } = setup({
    result: { schemaVersion: '1.0.0', windows: [existingWindow] },
    onGuard: (next) => { guard = next; },
    onSave: async () => { writes++; throw new Error('保存失败'); },
  }, {}, (message) => { prompts.push(message); return false; });
  try {
    r.render(); await flushHooks(); r.render();
    r.nodes('Button').find((node) => text(node) === '删除').props.onClick(); r.render();
    const save = r.nodes('Button').find((node) => text(node) === '保存草稿');
    save.props.onClick(); save.props.onClick();
    assert.equal(writes, 1);
    assert.equal(guard(), false);
    assert.equal(prompts.length, 0);
    await flushHooks(); r.render();
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '保存失败'));
    assert.equal(guard(), false);
    assert.match(prompts[0], /尚未保存/);
  } finally { r.dispose(); }
});
