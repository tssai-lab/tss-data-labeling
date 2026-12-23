import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';
import { loadTypeScriptModule } from '../../../scripts/qa/load-typescript-module.mjs';

const text = (node) => typeof node === 'string' || typeof node === 'number'
  ? String(node) : (node?.props?.children || []).map(text).join('');

test('等待提示显示实际耗时，长时间等待给出说明，卸载时停止计时', () => {
  let now = 1000;
  let tick;
  let cleared;
  const r = renderHooks(new URL('./LoadingFeedback.tsx', import.meta.url), {
    title: '后台解析中', children: '正在处理数据集',
  }, {
    antd: { Alert: 'Alert', Space: 'Space', Spin: 'Spin', Typography: { Text: 'Text' } },
  }, {
    Date: { now: () => now },
    setInterval: (callback) => { tick = callback; return 7; },
    clearInterval: (timer) => { cleared = timer; },
  });
  try {
    r.render();
    assert.match(text(r.nodes('Alert')[0].props.description), /本次已等待 0 秒/);
    now += 65000;
    tick(); r.render();
    const description = text(r.nodes('Alert')[0].props.description);
    assert.match(description, /本次已等待 1 分 5 秒/);
    assert.match(description, /等待时间较长/);
    assert.equal(r.nodes('Progress').length, 0);
  } finally { r.dispose(); }
  assert.equal(cleared, 7);
});

test('分页读取在下一页仍等待时报告实际已读取数量，失败不伪造完成', async () => {
  let rejectNext;
  const counts = [];
  const requests = [];
  const { collectPages } = loadTypeScriptModule(new URL('../../services/nativeLabeling.ts', import.meta.url), {
    './labeling': { labelingJson: async (path) => {
      requests.push(path);
      if (requests.length === 1) return { items: [{ id: 1 }, { id: 2 }], nextCursor: 'next' };
      return new Promise((resolve, reject) => { rejectNext = reject; });
    } },
  });
  const promise = collectPages('/items?scope=owned', undefined, (count) => counts.push(count));
  const rejected = assert.rejects(promise, /读取失败/);
  await flushHooks();
  assert.deepEqual(counts, [2]);
  assert.match(requests[1], /scope=owned&limit=100&cursor=next/);
  rejectNext(new Error('读取失败'));
  await rejected;
  assert.deepEqual(counts, [2]);
});

test('取消页面加载后不再上报迟到响应的进度，原调用仍返回完整记录', async () => {
  let resolvePage;
  const counts = [];
  const abort = new AbortController();
  const { collectPages } = loadTypeScriptModule(new URL('../../services/nativeLabeling.ts', import.meta.url), {
    './labeling': { labelingJson: () => new Promise((resolve) => { resolvePage = resolve; }) },
  });
  const promise = collectPages('/items', abort.signal, (count) => counts.push(count));
  abort.abort();
  resolvePage({ items: [{ id: 1 }], nextCursor: null });
  const rows = await promise;
  assert.equal(rows.length, 1);
  assert.deepEqual(counts, []);
});

test('解析阶段没有虚构百分比或显示已解析零条，完成后结束等待提示', async () => {
  let emit;
  const intervals = new Set();
  class Session {
    state = { stage: 'IDLE', hashProgress: 0, batch: null, error: '' };
    constructor({ onChange }) { emit = onChange; }
    async refresh() {}
    dispose() {}
  }
  const r = renderHooks(new URL('./ArchiveImportPanel.tsx', import.meta.url), {
    scope: 'native:p', category: 'Time Series Analysis', adapter: {}, nativeTasks: true,
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Progress: 'Progress', Space: 'Space', Table: 'Table', Tag: 'Tag', Typography: { Text: 'Text', Title: 'Title' } },
    '@ant-design/icons': { CloudUploadOutlined: 'UploadIcon', FileZipOutlined: 'ZipIcon' },
    '@/services/archiveImport.mjs': { ArchiveImportSession: Session, archivePolicy: { maxArchiveBytes: 1024 }, validateArchive: async () => {} },
    '@/services/energyImportArchive.mjs': { validateEnergyArchive: async () => {} },
    './LoadingFeedback': { default: 'LoadingFeedback' },
    './index.less': { default: {} },
  }, {
    localStorage: {}, window: { addEventListener() {}, removeEventListener() {} },
    setInterval: (callback) => { intervals.add(callback); return callback; },
    clearInterval: (timer) => intervals.delete(timer),
  });
  try {
    r.render();
    const batch = { batchId: 'b', status: 'PROCESSING', receivedBytes: 100, sizeBytes: 100, errors: [] };
    emit({ stage: 'PROCESSING', hashProgress: 100, batch, error: '' }); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 1);
    assert.match(text(r.nodes('LoadingFeedback')[0]), /后台正在解析/);
    assert.match(text(r.nodes('section')[0]), /解析数量将在完成后显示/);
    assert.equal(r.nodes('Progress').length, 0);
    emit({ stage: 'READY', hashProgress: 100, batch: { ...batch, status: 'READY', resourceCount: 215 }, error: '' }); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 0);
    assert.match(text(r.nodes('section')[0]), /已解析项 215/);
    assert.equal(intervals.size, 0);
    emit({ stage: 'FAILED', hashProgress: 100, batch: { ...batch, status: 'FAILED' }, error: '解析失败' }); r.render();
    assert.equal(r.nodes('LoadingFeedback').length, 0);
    assert.ok(r.nodes('Alert').some((node) => node.props.message === '解析失败'));
  } finally { r.dispose(); }
});
