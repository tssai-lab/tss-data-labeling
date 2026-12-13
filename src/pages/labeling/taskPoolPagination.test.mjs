import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => typeof node === 'string' ? node : (node?.props?.children || []).map(text).join('');
const table = (r) => r.nodes('Table')[0].props;
const control = (r, name) => [...r.nodes('Button'), ...r.nodes('Select')].find((node) => node.props['aria-label'] === name);
const currentPage = (r) => control(r, '任务广场页码').props.value;
const sample = (index) => ({ roundId: `round-${index}`, packageId: `package-${index}`, projectName: `项目${index}`, remainingSlots: 1 });
const entries = (count) => Array.from({ length: count }, (_, index) => sample(index));
function response(rows, cursor, size) {
  const offset = cursor ? Number(cursor.split(':')[1]) : 0;
  return { items: rows.slice(offset, offset + size), nextCursor: offset + size < rows.length ? `offset:${offset + size}` : null };
}

async function setup(pool, options = {}) {
  const calls = [], navigations = [], claims = [];
  const location = { pathname: '/labeling/tasks', search: '' };
  const r = renderHooks(new URL('./taskList.tsx', import.meta.url), {}, {
    '@umijs/max': { history: { push: (path) => navigations.push(path) }, useLocation: () => location },
    antd: { Alert: 'Alert', App: { useApp: () => ({ message: { success() {} } }) }, Button: 'Button', Card: 'Card',
      Empty: 'Empty', Input: { Search: 'Search', TextArea: 'TextArea' }, Modal: 'Modal', Select: 'Select',
      Space: 'Space', Table: 'Table', Tabs: 'Tabs', Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    '@/services/labeling': { operationKey: () => 'claim-key', describeLabelingError: (error) => error.message },
    '@/services/labelingTasks': { tasks: {
      me: async () => ({ canAnnotate: options.canAnnotate !== false }),
      pool: async (cursor, _signal, size = 20) => { calls.push({ cursor, size }); return pool(cursor, size, calls.length); },
      mine: options.mine || (async () => ({ items: [{ assignmentId: 'mine', status: 'CLAIMED' }], nextCursor: null })),
      claimRound: async (id, key) => { claims.push({ id, key }); return options.claim ? options.claim(id, key) : { assignmentId: 'claimed' }; },
      claim: async (id, key) => { claims.push({ id, key }); return { assignmentId: 'legacy' }; },
    } },
    '@/utils/formatDateTime': { formatDisplayDateTime: (value) => value },
    './MySubmissions': { default: 'MySubmissions' }, './StatusBadge': { default: 'StatusBadge' },
    './SpecSettingsUi': { DisabledAction: 'DisabledAction', HelpHint: 'HelpHint' },
    './useOwnerAction': { default: () => ({ run: async (_name, _body, action) => action('release-key') }) },
    './WorkspaceLayout': { default: 'WorkspaceLayout' }, './SectionPageHeader': { default: 'SectionPageHeader' },
    './workspaceUi.less': { default: {} },
  });
  r.render(); await flushHooks(); r.render();
  return { r, calls, navigations, claims, location };
}
async function click(r, name) {
  const item = control(r, name);
  assert.equal(!!item.props.disabled, false);
  item.props.onClick(); await flushHooks(); r.render();
}

test('读齐列表后立即显示全部页码，可直接跳到尚未访问的末页，翻页不再请求接口', async () => {
  const rows = entries(145);
  const { r, calls } = await setup((cursor, size) => response(rows, cursor, size));
  try {
    assert.equal(currentPage(r), 1);
    assert.equal(table(r).pagination, false);
    assert.equal(table(r).dataSource.length, 20);
    assert.equal(control(r, '任务广场页码').props.options.length, 8);
    assert.ok(r.nodes('Text').some((node) => text(node) === '共 145 个任务包 · 共 8 页'));
    assert.equal(calls.length, 2);
    assert.ok(calls.every((call) => call.size === 100));
    assert.equal(control(r, '任务广场上一页').props.disabled, true);
    assert.equal(r.nodes('Button').some((node) => text(node) === '加载更多'), false);
    await click(r, '任务广场下一页');
    assert.equal(currentPage(r), 2);
    assert.equal(table(r).dataSource.length, 20);
    assert.equal(table(r).dataSource[0].roundId, 'round-20');
    await click(r, '任务广场上一页');
    assert.equal(currentPage(r), 1);
    assert.equal(table(r).dataSource[0].roundId, 'round-0');
    assert.equal(control(r, '任务广场页码').props.options.length, 8);
    control(r, '任务广场页码').props.onChange(8); await flushHooks(); r.render();
    assert.equal(currentPage(r), 8);
    assert.equal(table(r).dataSource.length, 5);
    assert.equal(table(r).dataSource[0].roundId, 'round-140');
    assert.equal(control(r, '任务广场下一页').props.disabled, true);
    assert.equal(calls.length, 2);
    assert.equal(calls.at(-1).cursor, 'offset:100');
  } finally { r.dispose(); }
});

test('修改每页条数立即重算全部页码并回到第一页，刷新更新总数', async () => {
  let rows = entries(65);
  const { r, calls } = await setup((cursor, size) => response(rows, cursor, size));
  try {
    await click(r, '任务广场下一页');
    control(r, '任务广场每页条数').props.onChange(50); await flushHooks(); r.render();
    assert.equal(currentPage(r), 1);
    assert.equal(table(r).dataSource.length, 50);
    assert.equal(control(r, '任务广场页码').props.options.length, 2);
    assert.equal(calls.length, 1);
    await click(r, '任务广场下一页');
    assert.equal(table(r).dataSource.length, 15);
    assert.equal(control(r, '任务广场下一页').props.disabled, true);
    rows = entries(6);
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(currentPage(r), 1);
    assert.equal(table(r).dataSource.length, 6);
    assert.equal(control(r, '任务广场每页条数').props.value, 50);
    assert.equal(control(r, '任务广场页码').props.options.length, 1);
    assert.equal(calls.length, 2);
  } finally { r.dispose(); }
});

test('任务被其他人领完后刷新同步收缩全部页码，空列表显示零页', async () => {
  let rows = entries(25);
  const { r, calls } = await setup((cursor, size) => response(rows, cursor, size));
  try {
    await click(r, '任务广场下一页');
    assert.equal(currentPage(r), 2);
    rows = entries(20);
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(currentPage(r), 1);
    assert.equal(table(r).dataSource.length, 20);
    assert.equal(control(r, '任务广场下一页').props.disabled, true);
    assert.equal(calls.length, 2);
    rows = [];
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(table(r).dataSource.length, 0);
    assert.equal(control(r, '任务广场上一页').props.disabled, true);
    assert.equal(control(r, '任务广场下一页').props.disabled, true);
    assert.equal(control(r, '任务广场页码').props.options.length, 0);
    assert.ok(r.nodes('Text').some((node) => text(node) === '共 0 个任务包 · 共 0 页'));
  } finally { r.dispose(); }
});

test('读取后续服务器分页失败时保留上次完整结果，不用半份列表冒充总页数', async () => {
  let fail = false;
  let rows = entries(120);
  const { r } = await setup((cursor, size) => {
    if (cursor && fail) throw new Error('分页读取失败');
    return response(rows, cursor, size);
  });
  try {
    await click(r, '任务广场下一页');
    assert.equal(currentPage(r), 2);
    fail = true;
    rows = entries(145);
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(currentPage(r), 2);
    assert.equal(table(r).dataSource.length, 20);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '分页读取失败'));
    assert.equal(control(r, '任务广场页码').props.options.length, 6);
    fail = false;
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(currentPage(r), 1);
    assert.equal(table(r).dataSource.length, 20);
    assert.equal(control(r, '任务广场页码').props.options.length, 8);
    assert.equal(r.nodes('Alert').length, 0);
  } finally { r.dispose(); }
});

test('较早请求的迟到响应不能覆盖刷新结果', async () => {
  let resolveFirst;
  const { r } = await setup((_cursor, _size, call) => call === 1
    ? new Promise((resolve) => { resolveFirst = resolve; })
    : { items: [sample('fresh')], nextCursor: null });
  try {
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(table(r).dataSource[0].roundId, 'round-fresh');
    resolveFirst({ items: entries(20), nextCursor: 'offset:20' }); await flushHooks(); r.render();
    assert.equal(table(r).dataSource[0].roundId, 'round-fresh');
    assert.equal(control(r, '任务广场下一页').props.disabled, true);
  } finally { r.dispose(); }
});

test('第二页领取任务使用该行轮次，领取期间不能翻页，成功后进入实际领取包', async () => {
  let finishClaim;
  const { r, navigations, claims } = await setup((cursor, size) => response(entries(25), cursor, size), {
    claim: () => new Promise((resolve) => { finishClaim = resolve; }),
  });
  try {
    await click(r, '任务广场下一页');
    const row = table(r).dataSource[0];
    const action = table(r).columns.find((column) => column.title === '操作').render(undefined, row);
    const claim = action.props.children[0];
    assert.equal(claim.props.disabled, false);
    claim.props.onClick(); r.render();
    assert.deepEqual(claims, [{ id: 'round-20', key: 'claim-key' }]);
    assert.equal(control(r, '任务广场上一页').props.disabled, true);
    assert.equal(control(r, '任务广场每页条数').props.disabled, true);
    finishClaim({ assignmentId: 'assignment/20' }); await flushHooks(); r.render();
    assert.deepEqual(navigations, ['/labeling/assignments/assignment%2F20']);
  } finally { r.dispose(); }
});

test('切到我的任务不受迟到的任务广场响应影响，并保留原有加载更多', async () => {
  let resolvePool;
  const { r, location } = await setup(() => new Promise((resolve) => { resolvePool = resolve; }), {
    mine: async (cursor) => ({ items: [{ assignmentId: cursor ? 'mine-2' : 'mine-1', status: 'CLAIMED' }], nextCursor: cursor ? null : 'mine-next' }),
  });
  try {
    location.pathname = '/labeling/assignments'; r.render(); await flushHooks(); r.render();
    resolvePool({ items: entries(20), nextCursor: 'offset:20' }); await flushHooks(); r.render();
    assert.equal(table(r).dataSource[0].assignmentId, 'mine-1');
    assert.equal(table(r).pagination.current, 1);
    assert.equal(control(r, '任务广场页码'), undefined);
    r.nodes('Button').find((node) => text(node) === '加载更多').props.onClick(); await flushHooks(); r.render();
    assert.deepEqual(Array.from(table(r).dataSource, (row) => row.assignmentId), ['mine-1', 'mine-2']);
  } finally { r.dispose(); }
});

test('我的任务保留分页及表头状态筛选，刷新回到第一页', async () => {
  const rows = Array.from({ length: 15 }, (_, index) => ({
    assignmentId: `mine-${index}`, status: index < 12 ? 'CLAIMED' : 'SUBMITTED',
  }));
  const { r, location } = await setup(() => ({ items: [], nextCursor: null }), {
    mine: async () => ({ items: rows, nextCursor: null }),
  });
  try {
    location.pathname = '/labeling/assignments'; r.render(); await flushHooks(); r.render();
    table(r).onChange({ current: 2 }, {}, undefined, { action: 'paginate' }); r.render();
    assert.equal(table(r).pagination.current, 2);
    table(r).onChange({ current: 2 }, { status: ['SUBMITTED'] }, undefined, { action: 'filter' }); r.render();
    assert.equal(table(r).pagination.current, 1);
    assert.equal(table(r).dataSource.length, 3);
    assert.ok(table(r).dataSource.every((row) => row.status === 'SUBMITTED'));
    assert.deepEqual(Array.from(table(r).columns.find((column) => column.key === 'status').filteredValue), ['SUBMITTED']);
    table(r).onChange({ current: 1 }, { status: null }, undefined, { action: 'filter' }); r.render();
    assert.equal(table(r).dataSource.length, 15);
    table(r).onChange({ current: 2 }, {}, undefined, { action: 'paginate' }); r.render();
    r.nodes('Card')[0].props.extra.props.onClick(); await flushHooks(); r.render();
    assert.equal(table(r).pagination.current, 1);
    assert.equal(table(r).dataSource.length, 15);
    assert.equal(control(r, '任务广场页码'), undefined);
  } finally { r.dispose(); }
});

test('重复游标被阻止，避免无限翻页', async () => {
  const { r, calls } = await setup((cursor) => ({ items: entries(20), nextCursor: cursor || 'repeated' }));
  try {
    assert.equal(calls.length, 2);
    assert.equal(table(r).dataSource.length, 0);
    assert.equal(control(r, '任务广场页码').props.options.length, 0);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '任务分页信息已变化，请刷新后重试'));
  } finally { r.dispose(); }
});

test('读取多页时按轮次去重，同一个包的不同轮次仍分别计数', async () => {
  const first = { ...sample(1), packageId: 'same-package' };
  const second = { ...sample(2), packageId: 'same-package' };
  const { r } = await setup((cursor) => cursor
    ? { items: [{ ...first, remainingSlots: 2 }, sample(3)], nextCursor: null }
    : { items: [first, second], nextCursor: 'next' });
  try {
    assert.equal(table(r).dataSource.length, 3);
    assert.deepEqual(Array.from(table(r).dataSource, (row) => row.roundId), ['round-1', 'round-2', 'round-3']);
    assert.equal(table(r).dataSource[0].remainingSlots, 2);
    assert.ok(r.nodes('Text').some((node) => text(node) === '共 3 个任务包 · 共 1 页'));
  } finally { r.dispose(); }
});
