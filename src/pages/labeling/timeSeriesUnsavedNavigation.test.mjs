import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) =>
  typeof child === 'object' ? text(child) : child).join('');
const savedWindows = [
  { id: 'first', kind: 'INTERVAL', startTime: 0, endTime: 1000, labelId: 'normal' },
  { id: 'second', kind: 'INTERVAL', startTime: 1000, endTime: 2000, labelId: 'normal' },
];

async function setup() {
  let permit = false;
  let child;
  let key;
  let id = 0;
  const prompts = [];
  const writes = [];
  const primitives = {
    Alert: 'Alert', Button: 'Button', Card: 'Card', Drawer: 'Drawer',
    Empty: 'Empty', Input: { Search: 'Search', TextArea: 'TextArea' },
    InputNumber: 'InputNumber', Modal: { confirm() {} }, Select: 'Select', Space: 'Space', Spin: 'Spin', Tag: 'Tag',
    Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' },
  };
  const host = renderHooks(new URL('./NativeAssignment.tsx', import.meta.url), {}, {
    '@ant-design/icons': { LeftOutlined: 'Left', RightOutlined: 'Right' },
    '@umijs/max': {
      history: { block: () => () => {}, push() {} },
      useParams: () => ({ assignmentId: 'energy-assignment' }),
    },
    antd: primitives,
    '@/services/labeling': {
      describeLabelingError: (error) => error.message,
      operationKey: () => 'key', post: async () => ({}),
      labelingJson: async (_path, options) => {
        if (options.method === 'PUT') {
          const body = JSON.parse(options.body);
          writes.push(body);
          return { revision: writes.length + 1, assignmentRevision: writes.length + 1,
            result: body.result, explicitDone: body.explicitDone, savedAt: '2026-12-13T00:00:00Z' };
        }
        return {
          projectId: 'energy', status: 'IN_PROGRESS', specification: {
            editorKey: 'time-series-window-editor', templateVersion: '1.0.0',
            resultFormat: 'energy-time-series-v1', labels: [{ id: 'normal', name: '正常' }],
          },
          items: [
            { sampleId: 'one', draftRevision: 1, displayName: '站点日一',
              result: { schemaVersion: '1.0.0', windows: savedWindows } },
            { sampleId: 'two', draftRevision: 0, displayName: '站点日二' },
          ],
        };
      },
    },
    '@/utils/formatDateTime': { formatDisplayDateTime: () => '' },
    './annotationWorkspace.less': { default: {} },
    './assignment': { default: 'LegacyAssignment' },
    './HistoryAnnotation': { default: 'HistoryAnnotation' },
    './AssignmentToolbar': { default: 'AssignmentToolbar' },
    './WorkspaceLayout': { default: 'WorkspaceLayout' },
    './TimeSeriesWindowEditor': { default: 'WindowEditor' },
    './RecordDataEditor': { default: 'RecordEditor' },
  });
  async function render() {
    host.render();
    const node = host.nodes('WindowEditor')[0];
    if (!node) return;
    if (key !== node.props.key) {
      child?.dispose();
      key = node.props.key;
      child = renderHooks(new URL('./TimeSeriesWindowEditor.tsx', import.meta.url), { ...node.props }, {
        antd: primitives,
        '@/services/annotationId.mjs': { annotationId: () => `new-${++id}` },
        '@/services/labeling': {
          describeLabelingError: (error) => error.message,
          labelingJson: async () => ({ series: { time: Array.from({ length: 24 }, (_, i) => i * 3600000), value: Array(24).fill(1) } }),
        },
        './EnergyReferencePanel': { default: () => null },
        './InstructionNote': { default: 'InstructionNote' },
        './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
      }, { window: { confirm: (message) => { prompts.push(message); return permit; } } });
    } else Object.assign(child.props, node.props);
    child.render(); await flushHooks(); child.render();
  }
  host.render(); await flushHooks(); await render();
  function addWindow() {
    const currentTarget = {
      getBoundingClientRect: () => ({ left: 0, width: 900, height: 340 }),
      setPointerCapture() {}, hasPointerCapture: () => false,
    };
    const event = (clientX) => ({ currentTarget, clientX, button: 0, isPrimary: true, pointerId: 1 });
    child.nodes('svg')[0].props.onPointerDown(event(68));
    child.nodes('svg')[0].props.onPointerUp(event(68 + 808 * 3 / 24)); child.render();
    child.nodes('Button').find((node) => text(node) === '添加窗口').props.onClick();
  }
  return {
    host, writes, prompts, render, addWindow,
    child: () => child,
    permit: (next) => { permit = next; },
    sampleId: () => host.nodes('WindowEditor')[0].props.path.split('/').at(-2),
    count: () => child.nodes('rect').filter((node) => node.props['aria-label'] === '已添加标注区间').length,
    navigate(method, target = 'two') {
      if (method === 'list') host.nodes('button').find((node) => text(node).includes(target === 'one' ? '站点日一' : '站点日二')).props.onClick();
      else {
        const navigation = host.nodes('AssignmentToolbar')[0].props.navigation.props.children;
        if (method === 'select') navigation.find((node) => node?.props?.['aria-label'] === '当前标注样本').props.onChange(target);
        else navigation.find((node) => node?.props?.['aria-label'] === '下一条样本').props.onClick();
      }
    },
    dispose() { child?.dispose(); host.dispose(); },
  };
}

for (const method of ['next', 'select', 'list']) {
  test(`正式任务 ${method} 切换在已保存草稿再次修改后提示，取消保留，放弃后恢复服务器草稿`, async () => {
    const r = await setup();
    try {
      assert.equal(r.count(), 2);
      r.addWindow();
      r.navigate(method);
      await r.render();
      assert.equal(r.sampleId(), 'one');
      assert.equal(r.count(), 3);
      assert.equal(r.prompts.length, 1);
      assert.match(r.prompts[0], /尚未保存/);
      assert.equal(r.writes.length, 0);
      r.permit(true);
      r.navigate(method); await r.render();
      assert.equal(r.sampleId(), 'two');
      assert.equal(r.count(), 0);
      r.navigate('select', 'one'); await r.render();
      assert.equal(r.count(), 2);
      assert.equal(r.writes.length, 0);
    } finally { r.dispose(); }
  });
}

test('保存第三个窗口后切换不再提示，再回来保留三条已保存窗口', async () => {
  const r = await setup();
  try {
    r.addWindow(); r.child().render();
    r.child().nodes('Button').find((node) => text(node) === '保存草稿').props.onClick();
    await flushHooks(); await r.render();
    assert.equal(r.writes.length, 1);
    assert.equal(r.writes[0].result.windows.length, 3);
    r.navigate('next'); await r.render();
    assert.equal(r.sampleId(), 'two');
    assert.equal(r.prompts.length, 0);
    r.navigate('select', 'one'); await r.render();
    assert.equal(r.count(), 3);
  } finally { r.dispose(); }
});
