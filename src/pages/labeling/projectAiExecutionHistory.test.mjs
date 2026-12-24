import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';
import { loadTypeScriptModule } from '../../../scripts/qa/load-typescript-module.mjs';

const sample = (id) => ({ sampleId: id, batchId: 'batch', sourcePath: `${id}.png`, mediaType: 'image/png', metadata: {} });
const versions = [1, 2].map((versionNo) => ({
  specVersionId: `spec-${versionNo}`, versionNo, taskType: 'IMAGE_CLASSIFICATION',
  labels: [{ id: 'ok', name: `规范${versionNo}真实标签` }], editorConfig: {},
}));
const project = { projectId: 'project', taskType: 'IMAGE_CLASSIFICATION', specVersions: versions };
const samples = [sample('a'), sample('b'), sample('unrelated')];
const history = [
  { executionId: 'old', projectId: 'project', specVersionId: 'spec-1', modelVersion: 'real-old-model', createdAt: '2026-12-01T00:00:00Z' },
  { executionId: 'new', projectId: 'project', specVersionId: 'spec-2', modelVersion: 'real-new-model', createdAt: '2026-12-20T00:00:00Z' },
];
const executions = Object.fromEntries(history.map((entry) => [entry.executionId, {
  ...entry, roundId: `round-${entry.executionId}`, status: 'SUCCEEDED', sampleCount: 1, pendingCount: 0,
}]));

function setup({ cached, requestedExecutionId, entries = history, fail = false, holdOld = false } = {}) {
  const requests = [], loaded = [];
  let failed = fail;
  let releaseOld;
  const oldRequest = holdOld ? new Promise((resolve) => { releaseOld = resolve; }) : undefined;
  const storage = new Map(cached === undefined ? [] : [['labeling-prelabel:project', cached]]);
  const network = async (path) => {
    requests.push(path);
    if (failed) throw new Error('服务器读取失败');
    const [route, query] = path.split('?');
    if (route === '/projects/project/ai-executions') {
      const cursor = new URLSearchParams(query).get('cursor');
      return cursor ? { items: entries.slice(1), nextCursor: null }
        : { items: entries.slice(0, 1), nextCursor: entries.length > 1 ? 'next-page' : null };
    }
    if (route === '/projects/project/rounds') return {
      items: history.map((entry) => ({ roundId: `round-${entry.executionId}`, instructions: `真实说明-${entry.executionId}` })), nextCursor: null,
    };
    if (route === '/projects/project/sample-reviews') return { items: [
      { executionId: 'new', specVersionId: 'spec-2', sampleId: 'b', status: 'ACCEPTED', reason: '真实核查通过' },
      { executionId: 'other', specVersionId: 'spec-2', sampleId: 'b', status: 'NEEDS_REVISION', reason: '其他执行的说明' },
    ], nextCursor: null };
    const match = route.match(/^\/ai-executions\/(old|new)(\/results)?$/);
    assert.ok(match, `意外请求：${path}`);
    const id = match[1];
    if (id === 'old' && !match[2] && oldRequest) await oldRequest;
    return match[2] ? { items: [{
      sampleId: id === 'new' ? 'b' : 'a', status: 'SUCCEEDED', resultId: `answer-${id}`,
      result: { labelId: 'ok' }, confidence: .83, reviewable: true,
    }], nextCursor: null } : executions[id];
  };
  let r;
  const onSession = (session) => { loaded.push(session); r.props.session = session; };
  r = renderHooks(new URL('./ProjectAiExecution.tsx', import.meta.url), {
    project, samples, requestedExecutionId, onSession, onExecutionChange() {}, onReview() {}, onStart() {},
  }, {
    antd: Object.fromEntries(['Alert', 'Button', 'Card', 'Empty', 'Select', 'Space', 'Spin'].map((name) => [name, name])),
    '@/services/labeling': { labelingJson: network, describeLabelingError: (error) => error.message },
    '../../services/labeling': { labelingJson: network },
    './NativeAi': { default: 'NativeAi' },
    './presentation': { labelingDateTime: (value) => value, specVersionName: (value) => `第${value}版` },
  }, {
    AbortController,
    sessionStorage: { getItem: (key) => storage.get(key), setItem: (key, value) => storage.set(key, value) },
  });
  const settle = async () => { r.render(); await flushHooks(); r.render(); await flushHooks(); r.render(); };
  return { r, requests, loaded, settle, releaseOld, recover: () => { failed = false; } };
}

test('新窗口没有缓存时，从分页历史恢复最新真实执行及其冻结规范和样本范围', async () => {
  const { r, settle, loaded, requests } = setup();
  try {
    await settle();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].execution.executionId, 'new');
    assert.equal(loaded[0].version.specVersionId, 'spec-2');
    assert.deepEqual(Array.from(loaded[0].samples, (entry) => entry.sampleId), ['b']);
    assert.equal(loaded[0].config.modelId, 'real-new-model');
    assert.equal(loaded[0].config.instructions, '真实说明-new');
    assert.equal(loaded[0].results[0].label, '规范2真实标签');
    assert.equal(loaded[0].results[0].status, '已确认');
    assert.equal(loaded[0].results[0].reason, '真实核查通过');
    assert.equal(r.nodes('NativeAi')[0].props.demonstration, undefined);
    assert.equal(r.nodes('NativeAi')[0].props.results[0].resultId, 'answer-new');
    assert.equal(r.nodes('Select')[0].props.options[0].value, 'new');
    assert.ok(requests.some((path) => path.includes('cursor=next-page')));
  } finally { r.dispose(); }
});

test('损坏或过期的临时缓存不阻止恢复真实记录，链接指定的执行优先于缓存', async () => {
  for (const cached of ['broken JSON', JSON.stringify({ executionId: 'deleted' }), JSON.stringify({ executionId: 'new' })]) {
    const { r, loaded, settle } = setup({ cached, requestedExecutionId: 'old' });
    try {
      await settle();
      assert.equal(loaded[0].execution.executionId, 'old');
      assert.equal(loaded[0].version.specVersionId, 'spec-1');
      r.props.requestedExecutionId = 'new';
      await settle();
      assert.equal(loaded.at(-1).execution.executionId, 'new');
      assert.equal(r.nodes('NativeAi')[0].props.results[0].resultId, 'answer-new');
    } finally { r.dispose(); }
  }
});

test('没有执行记录时显示真实空状态，不生成示例样本或请求虚构执行', async () => {
  const { r, loaded, requests, settle } = setup({ entries: [] });
  try {
    await settle();
    assert.equal(loaded.length, 0);
    assert.equal(r.nodes('NativeAi').length, 0);
    assert.equal(r.nodes('Empty')[0].props.description, '当前项目暂无 AI 执行记录。');
    assert.ok(requests.every((path) => !path.startsWith('/ai-executions/')));
  } finally { r.dispose(); }
});

test('快速切换执行后，较晚返回的旧请求不能覆盖当前执行或选择偏好', async () => {
  const { r, loaded, settle, releaseOld } = setup({ requestedExecutionId: 'old', holdOld: true });
  try {
    await settle();
    assert.equal(r.nodes('NativeAi').length, 0);
    r.props.requestedExecutionId = 'new';
    await settle();
    assert.equal(loaded.at(-1).execution.executionId, 'new');
    releaseOld();
    await settle();
    assert.equal(loaded.length, 1);
    assert.equal(r.nodes('NativeAi')[0].props.execution.modelId, 'real-new-model');
  } finally { releaseOld(); r.dispose(); }
});

test('读取失败显示错误并可重试，不降级成示例，错误执行链接也不悄悄打开其他执行', async () => {
  const { r, loaded, settle, recover } = setup({ fail: true });
  try {
    await settle();
    assert.equal(r.nodes('NativeAi').length, 0);
    assert.equal(r.nodes('Alert')[0].props.description, '服务器读取失败');
    recover();
    r.nodes('Alert')[0].props.action.props.onClick();
    await settle();
    assert.equal(loaded.at(-1).execution.executionId, 'new');
    r.props.requestedExecutionId = 'not-in-project';
    await settle();
    assert.equal(r.nodes('NativeAi').length, 0);
    assert.match(r.nodes('Alert')[0].props.description, /找不到指定/);
  } finally { r.dispose(); }
});

test('恢复执行拒绝跨项目记录、缺失规范及不完整样本范围', async () => {
  for (const change of [{ projectId: 'other' }, { specVersionId: 'missing' }, { sampleCount: 2 }]) {
    const detail = { ...executions.new, ...change };
    const { loadProjectAiExecution } = loadTypeScriptModule(new URL('../../services/projectAiExecution.ts', import.meta.url), {
      './labeling': { labelingJson: async (path) => path.includes('/results') ? {
        items: [{ sampleId: 'b', status: 'SUCCEEDED', result: { labelId: 'ok' } }], nextCursor: null,
      } : path.includes('/rounds') ? { items: [{ roundId: detail.roundId }], nextCursor: null }
        : path.includes('/sample-reviews') ? { items: [], nextCursor: null } : detail },
    });
    await assert.rejects(loadProjectAiExecution(project, samples, 'new', new AbortController().signal),
      change.projectId ? /不属于当前项目/ : change.specVersionId ? /标注规范/ : /样本范围不完整/);
  }
});

test('真实时序与记录结果恢复时保留说明、置信度和审核状态', () => {
  const { projectAiResults } = loadTypeScriptModule(new URL('../../services/projectAiExecution.ts', import.meta.url), {
    './labeling': {},
  });
  const result = { schemaVersion: '1.0.0', notes: '真实能耗依据', confidence: .7, windows: [
    { id: 'day', kind: 'DAY', startTime: 0, endTime: 86400000, labelId: 'ok' },
  ] };
  const [row] = projectAiResults([{ sampleId: 'a', status: 'SUCCEEDED', result, confidence: .7 }], samples, versions[0], [
    { sampleId: 'a', status: 'ACCEPTED', reason: '核查通过' },
  ]);
  assert.equal(row.windowResult.notes, '真实能耗依据');
  assert.equal(row.windowResult.confidence, .7);
  assert.equal(row.status, '已确认');
  const [record] = projectAiResults([{ sampleId: 'a', status: 'SUCCEEDED', confidence: .8,
    result: { schemaVersion: 'structured-entity-result@1.0.0', entities: [], relations: [], notes: '实体核查备注' },
  }], samples, versions[0]);
  assert.equal(record.entityResult.notes, '实体核查备注');
});

test('修订结果只在对应的 AI 批次恢复为已确认，原始候选仍可查看', () => {
  const { projectAiResults } = loadTypeScriptModule(new URL('../../services/projectAiExecution.ts', import.meta.url), {
    './labeling': {},
  });
  const original = { labelId: 'ok' };
  const corrected = { labelId: 'other' };
  const outputs = [{ sampleId: 'a', status: 'SUCCEEDED', result: original, reviewable: true }];
  const reviews = [{ sampleId: 'a', status: 'ACCEPTED', revision: 5,
    executionId: null, revisionExecutionId: 'source', revisedResult: corrected }];
  const [row] = projectAiResults(outputs, samples, versions[0], reviews, 'source');
  assert.equal(row.status, '已确认');
  assert.equal(row.annotationResult, original);
  assert.equal(row.revisedResult, corrected);
  assert.equal(row.reviewRevision, 5);
  const [other] = projectAiResults(outputs, samples, versions[0], reviews, 'different');
  assert.equal(other.status, '已采用其他候选');
  assert.equal(other.reviewable, false);
  assert.equal(other.revisedResult, undefined);
});

test('其他批次的已确认结果锁定相同样本，取消执行保留独立状态', () => {
  const { projectAiResults } = loadTypeScriptModule(new URL('../../services/projectAiExecution.ts', import.meta.url), {
    './labeling': {},
  });
  const outputs = [
    { sampleId: 'a', status: 'SUCCEEDED', result: { labelId: 'ok' }, reviewable: true },
    { sampleId: 'b', status: 'CANCELLED', reviewable: false },
  ];
  for (const specVersionId of ['spec-1', 'spec-2']) {
    const reviews = [{ sampleId: 'a', status: 'ACCEPTED', executionId: 'winner', specVersionId }];
    const [other, cancelled] = projectAiResults(outputs, samples, versions[0], reviews, 'different');
    assert.equal(other.status, '已采用其他候选');
    assert.equal(other.reviewable, false);
    assert.equal(cancelled.status, '已取消');
    assert.equal(cancelled.reviewable, false);
  }
});

test('AI 重标状态和原因只在原执行批次恢复', () => {
  const { projectAiResults } = loadTypeScriptModule(new URL('../../services/projectAiExecution.ts', import.meta.url), {
    './labeling': {},
  });
  const outputs = [{ sampleId: 'a', status: 'SUCCEEDED', result: { labelId: 'ok' }, resultId: 'candidate', reviewable: true }];
  const reviews = [{ sampleId: 'a', status: 'NEEDS_REVISION', executionId: null,
    reworkExecutionId: 'source', reason: '按项目规则重新判断' }];

  const [original] = projectAiResults(outputs, samples, versions[0], reviews, 'source');
  assert.equal(original.status, '需重标');
  assert.equal(original.reason, '按项目规则重新判断');
  assert.equal(original.resultId, 'candidate');
  assert.equal(original.reviewable, true);

  const [other] = projectAiResults(outputs, samples, versions[0], reviews, 'different');
  assert.equal(other.status, '待核查');
  assert.equal(other.reason, undefined);
});

test('已重新发布的旧候选保留原因和新执行入口，仅在新结果确认时显示已替代', () => {
  const { projectAiResults } = loadTypeScriptModule(new URL('../../services/projectAiExecution.ts', import.meta.url), {
    './labeling': {},
  });
  const original = { labelId: 'ok' };
  const cases = [
    ['PUBLISHED', '重标已发布'],
    ['FAILED', '重标执行失败'],
    ['CANCELLED', '重标已取消'],
    ['SUPERSEDED', '已被新结果替代'],
  ];
  for (const [status, label] of cases) {
    const outputs = [{ sampleId: 'a', status: 'SUCCEEDED', result: original, reviewable: true,
      rework: { executionId: 'new', status, reason: '核对原文' } }];
    const [row] = projectAiResults(outputs, samples, versions[0], [], 'old');
    assert.equal(row.status, label);
    assert.equal(row.annotationResult, original);
    assert.equal(row.reason, '核对原文');
    assert.equal(row.reworkExecutionId, 'new');
    assert.equal(row.reviewable, false);

    const [afterAcceptance] = projectAiResults(outputs, samples, versions[0], [{
      sampleId: 'a', executionId: status === 'SUPERSEDED' ? 'new' : 'another-batch', status: 'ACCEPTED',
    }], 'old');
    assert.equal(afterAcceptance.status, status === 'SUPERSEDED' ? '已被新结果替代' : '已采用其他候选');
    assert.equal(afterAcceptance.reason, '核对原文');
    assert.equal(afterAcceptance.reworkExecutionId, 'new');
    assert.equal(afterAcceptance.reviewable, false);
  }
});
