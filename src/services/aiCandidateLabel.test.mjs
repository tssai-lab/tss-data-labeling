import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAiCandidateLabel, formatAiEntityMentions, formatAiRelationMentions } from './aiCandidateLabel.mjs';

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

test('displays entity text from frozen record positions and preserves repeated mentions', () => {
  const record = { description: '😀周予清遇到周予清', 'a/b~': ['云岫智造'] };
  const entities = [
    { id: 'e1', path: '/description', start: 2, end: 5, labelId: 'person' },
    { id: 'e2', path: '/a~1b~0/0', start: 0, end: 4, labelId: 'org' },
    { id: 'e3', path: '/description', start: 7, end: 10, labelId: 'person' },
    { id: 'invalid', path: '/description', start: 11, end: 16, labelId: 'person' },
  ];
  const labels = [{ id: 'person', name: '人物' }, { id: 'org', name: '组织' }];
  assert.deepEqual(formatAiEntityMentions(entities, record, labels), [
    { id: 'e1', text: '人物：周予清' },
    { id: 'e2', text: '组织：云岫智造' },
    { id: 'e3', text: '人物：周予清' },
  ]);
  assert.deepEqual(formatAiEntityMentions(entities, undefined, labels), []);
});

test('shows relations with field and entity endpoints from the source record', () => {
  const record = { person: { name: '周予清' }, description: '😀云岫智造', founded: 2009 };
  const labels = [{ id: 'works_for', name: '任职于' }, { id: 'founded', name: '成立于' }];
  const result = {
    schemaVersion: 'semi-structured-relation-result@1.0.0',
    entities: [{ id: 'company', path: '/description', start: 2, end: 6, labelId: 'org' }],
    relations: [
      { from: '/person/name', to: 'company', labelId: 'works_for' },
      { from: 'company', to: '/founded', labelId: 'founded' },
    ],
  };
  assert.equal(formatAiCandidateLabel(result, {}, labels), '任职于、成立于');
  assert.deepEqual(formatAiRelationMentions(result, record, labels).map(({ text }) => text), [
    '周予清 → 任职于 → 云岫智造', '云岫智造 → 成立于 → 2009',
  ]);
  assert.equal(formatAiCandidateLabel({ ...result, relations: [] }, {}, labels), '无关系');
});
