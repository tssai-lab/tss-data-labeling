import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAiCandidateLabel } from './aiCandidateLabel.mjs';

test('resolves stored labels by the result control and the supplied spec version', () => {
  const regions = [
    { from_name: 'classification', value: { choices: ['label_a'] } },
    { from_name: 'energy_events', value: { timeserieslabels: ['label_a'], start: 12, end: 12 } },
    { from_name: 'classification', value: { choices: ['label_a'] } },
  ];
  const savedSpec = {
    classification: { labels_attrs: { label_a: { value: '异常' } } },
    energy_events: { labels_attrs: { label_a: { value: '尖峰' } } },
  };
  const renamedSpec = {
    ...savedSpec, classification: { labels_attrs: { label_a: { value: '缺陷' } } },
  };
  assert.equal(formatAiCandidateLabel({ result: regions }, savedSpec), '异常、尖峰（12–12）');
  assert.equal(formatAiCandidateLabel({ result: regions }, renamedSpec), '缺陷、尖峰（12–12）');
});

test('preserves labels from older results and ignores rationale text', () => {
  assert.equal(formatAiCandidateLabel({ result: [{ value: { choices: ['正常'] } }] }), '正常');
  assert.equal(formatAiCandidateLabel({ result: [{ value: { text: ['判断依据'] } }] }), '未生成标注区域');
});

test('formats a native classification result using the frozen spec labels', () => {
  assert.equal(formatAiCandidateLabel({ labelId: 'defect' }, {}, [
    { id: 'defect', name: '缺陷' },
  ]), '缺陷');
  assert.equal(formatAiCandidateLabel({ labelId: 'unknown' }), 'unknown');
});

test('summarizes native time windows with the frozen labels', () => {
  const labels = [{ id: 'spike', name: '尖峰' }, { id: 'dip', name: '跌落' }];
  assert.equal(formatAiCandidateLabel({ windows: [
    { labelId: 'spike' }, { labelId: 'dip' }, { labelId: 'spike' },
  ] }, {}, labels), '尖峰、跌落');
  assert.equal(formatAiCandidateLabel({ windows: [] }, {}, labels), '无标注窗口');
});
