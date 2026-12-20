import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const rows = ['IMAGE', 'TIME_SERIES', 'STRUCTURED', 'SEMI_STRUCTURED'].map((category) => ({
  category, limitSamples: 5000, usedSamples: 0, remainingSamples: 5000,
}));
const text = (node) => typeof node === 'string' ? node : (node?.props?.children || []).map(text).join('');

function setup(load) {
  const calls = [];
  const runtime = renderHooks(new URL('./SampleQuotaSummary.tsx', import.meta.url), { revision: 0 }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Progress: 'Progress', Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    '@/services/labeling': { describeLabelingError: (error) => error.message },
    '@/services/labelingSampleQuotas': { getSampleQuotas: (signal) => { calls.push(signal); return load(calls.length); } },
  });
  return { runtime, calls };
}

test('只展示服务器配置的四类额度，刷新后读回当前用量', async () => {
  const { runtime: r, calls } = setup(async (call) => call === 1 ? rows : rows.map((row) => ({ ...row, usedSamples: 5000, remainingSamples: 0 })));
  try {
    r.render(); await flushHooks(); r.render();
    assert.equal(r.nodes('Progress').length, 4);
    assert.ok(r.nodes('Text').some((node) => text(node) === '半结构化'));
    assert.ok(r.nodes('Text').some((node) => text(node) === '剩余 5,000 条'));
    r.nodes('Card')[0].props.extra.props.onClick(); r.render(); await flushHooks(); r.render();
    assert.equal(calls.length, 2);
    assert.ok(r.nodes('Progress').every((node) => node.props.percent === 100 && node.props.status === 'exception'));
    assert.ok(r.nodes('Text').some((node) => text(node) === '剩余 0 条'));
  } finally { r.dispose(); }
});

test('未配置额度的账号和旧版后端不显示虚构额度，其他查询失败可重试', async () => {
  for (const value of ['unlimited', 'legacy', 'failure']) {
    const { runtime: r } = setup(async () => {
      if (value === 'legacy') throw { status: 404 };
      if (value === 'failure') throw new Error('连接失败');
      return [];
    });
    try {
      r.render(); await flushHooks(); r.render();
      assert.equal(r.nodes('Card').length, value === 'failure' ? 1 : 0);
      assert.equal(r.nodes('Progress').length, 0);
      if (value === 'failure') assert.equal(r.nodes('Alert')[0].props.description, '连接失败');
    } finally { r.dispose(); }
  }
});

test('页面刷新触发重读，较早返回的响应不能覆盖新用量', async () => {
  let finish;
  const { runtime: r, calls } = setup((call) => call === 1 ? new Promise((resolve) => { finish = resolve; })
    : Promise.resolve(rows.map((row) => ({ ...row, usedSamples: 10, remainingSamples: 4990 }))));
  try {
    r.render(); await flushHooks(); r.render();
    r.props.revision = 1; r.render(); await flushHooks(); r.render();
    assert.equal(calls[0].aborted, true);
    finish(rows); await flushHooks(); r.render();
    assert.ok(r.nodes('Text').some((node) => text(node) === '剩余 4,990 条'));
  } finally { r.dispose(); }
});
