import assert from 'node:assert/strict';
import test from 'node:test';
import dayjs from 'dayjs';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) => typeof child === 'object' ? text(child) : child).join('');
const button = (r, label) => r.nodes('Button').find((node) => text(node) === label)
  || r.nodes('Modal').filter((node) => node.props.okText === label).map((node) => ({
    props: { ...node.props.okButtonProps, onClick: node.props.onOk },
  }))[0];

function setup({ snapshots = [], reviews = [{ sampleId: 'a', specVersionId: 'v', status: 'ACCEPTED' }], failOnce = false, formats = [{ name: 'JSON', title: 'JSON', enabled: true }] } = {}) {
  const calls = [];
  let refreshes = 0;
  const version = { specVersionId: 'v', versionNo: 1 };
  const props = { project: { projectId: 'project', status: 'OPEN', revision: 1, specVersions: [version] }, reviews, snapshots,
    run: async (action) => action(), refresh: () => refreshes++, busy: false };
  const antd = Object.fromEntries(['Alert', 'Button', 'Card', 'Checkbox', 'Dropdown', 'Input', 'Modal', 'Select', 'Space', 'Table', 'Tag'].map((name) => [name, name]));
  antd.Typography = { Paragraph: 'Paragraph', Text: 'Text' };
  const r = renderHooks(new URL('./NativeOutcome.tsx', import.meta.url), props, {
    antd, dayjs: { default: dayjs }, './OutcomeDetails': { default: 'OutcomeDetails' }, './outcome.less': { default: {} },
    './SpecSettingsUi': { HelpHint: 'HelpHint' },
    '@/services/labeling': { describeLabelingError: (e) => e.message, operationKey: () => `key-${calls.length}`,
      labelingJson: async (path, options) => {
        calls.push({ path, options });
        return { formats };
      },
      post: async (path, body, key) => {
        calls.push({ path, body, key });
        if (failOnce) { failOnce = false; throw Error('网络中断'); }
        return { snapshot: { finalSnapshotId: 'snapshot', sampleCount: 1 }, export: { exportId: 'job' } };
      },
    },
    '@/services/nativeLabeling': { collectPages: async (path) => {
      calls.push({ path });
      return [{ exportId: 'old-job', status: 'SUCCEEDED', format: 'JSON', finalSnapshotIds: ['old'], sampleCount: 1 }];
    } },
  }, { setInterval: () => 1, clearInterval() {} });
  return { r, props, calls, refreshes: () => refreshes };
}

test('current confirmed results export without manually creating or naming a snapshot', async () => {
  const { r, calls, refreshes } = setup();
  r.render(); await flushHooks(); r.render();
  assert.ok(calls.some((call) => call.path === '/projects/project/plugin-export-formats'));
  assert.ok(calls.some((call) => call.path === '/projects/project/exports'));
  assert.equal(button(r, '保存成果版本'), undefined);
  assert.equal(button(r, '生成导出包').props.disabled, false);
  assert.equal(r.nodes('Input').find((node) => node.props['aria-label'] === '成果名称（可选）').props.value, '');
  button(r, '生成导出包').props.onClick(); await flushHooks(); r.render();
  const created = calls.find((call) => call.path === '/projects/project/deliveries');
  assert.equal(created.body.format, 'JSON');
  assert.equal(created.body.includeOriginals, true);
  assert.equal(created.body.name, undefined);
  assert.equal(refreshes(), 1);
  assert.ok(r.nodes('Alert').some((node) => node.props.type === 'success'));
  r.dispose();
});

test('failed direct export keeps the entered name and reuses its idempotency key on retry', async () => {
  const { r, calls } = setup({ failOnce: true });
  r.render(); await flushHooks(); r.render();
  r.nodes('Input').find((node) => node.props['aria-label'] === '成果名称（可选）').props.onChange({ target: { value: '第一批交付' } });
  r.render(); button(r, '生成导出包').props.onClick(); await flushHooks(); r.render();
  assert.equal(r.nodes('Input')[0].props.value, '第一批交付');
  assert.ok(r.nodes('Alert').some((node) => node.props.message === '网络中断'));
  button(r, '生成导出包').props.onClick(); await flushHooks(); r.render();
  const posts = calls.filter((call) => call.path.endsWith('/deliveries'));
  assert.equal(posts.length, 2);
  assert.equal(posts[0].key, posts[1].key);
  assert.equal(posts[1].body.name, '第一批交付');
  assert.equal(r.nodes('Input')[0].props.value, '');
  r.dispose();
});

test('historical export uses the selected frozen version while delivery records remain project-wide', async () => {
  const snapshot = { finalSnapshotId: 'old', name: '确认成果', createdAt: '2026-11-19T00:00:00Z', sampleCount: 1 };
  const { r, calls } = setup({ snapshots: [snapshot], reviews: [] });
  r.render(); await flushHooks(); r.render();
  assert.equal(button(r, '生成导出包').props.disabled, true);
  r.nodes('Select').find((node) => node.props['aria-label'] === '导出范围').props.onChange('old');
  r.render(); await flushHooks(); r.render();
  assert.ok(calls.some((call) => call.path === '/final-snapshots/old/plugin-export-formats'));
  assert.equal(button(r, '生成导出包').props.disabled, false);
  const table = r.nodes('Table').find((node) => node.props.rowKey === 'exportId');
  assert.match(table.props.columns[0].render(null, table.props.dataSource[0]), /^成果版本 · /);
  assert.equal(table.props.dataSource[0].sampleCount, 1);
  button(r, '生成导出包').props.onClick(); await flushHooks();
  const created = calls.find((call) => call.path === '/projects/project/exports' && call.body);
  assert.deepEqual(Array.from(created.body.finalSnapshotIds), ['old']);
  assert.equal(calls.some((call) => call.path.endsWith('/deliveries')), false);
  r.dispose();
});


test('new image JSONL and time-window CSV formats are selectable with clear names', async () => {
  for (const [format, label] of [['JSONL', '分类结果 JSONL · ZIP'], ['time-series-window-csv-zip', '时序窗口 CSV · ZIP']]) {
    const { r, calls } = setup({ formats: [{ name: format, title: format, enabled: true }] });
    r.render(); await flushHooks(); r.render();
    const picker = r.nodes('Select').find((node) => node.props['aria-label'] === '导出格式');
    assert.equal(picker.props.value, format);
    assert.equal(picker.props.options[0].label, label);
    button(r, '生成导出包').props.onClick(); await flushHooks();
    assert.equal(calls.find((call) => call.path.endsWith('/deliveries')).body.format, format);
    r.dispose();
  }
});
