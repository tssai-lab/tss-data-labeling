import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || [])
  .map((item) => typeof item === 'object' ? text(item) : item).join('');

test('时序候选明细按每个样本展示模型判定说明，长文本可展开且不混入审核备注', () => {
  const sample = { sampleId: 'sample-1', sourcePath: 'energy.json', metadata: {}, mediaType: 'application/json' };
  const windowResult = {
    schemaVersion: '2.0.0',
    notes: '当日日值高于历史中位数的150%。\n需结合生产情况复核。',
    windows: [{ id: 'prediction-0', startTime: 1000, endTime: 2000, labelId: 'spike' }],
  };
  const first = { sample, windowResult, label: '尖峰', confidence: null, status: '待核查', reason: '审核备注不是模型判定说明' };
  const second = { ...first, sample: { ...sample, sampleId: 'sample-2' },
    windowResult: { ...windowResult, notes: '第二个样本的独立判定依据。'.repeat(50) } };
  const r = renderHooks(new URL('./AiExecutionShowcase.tsx', import.meta.url), {
    project: { projectId: 'project-1', taskType: 'TIME_SERIES' }, samples: [sample],
    results: [first, second],
    progress: 100, running: false, modelName: '模型', instructions: '',
    specLabels: [{ id: 'spike', name: '尖峰' }],
  }, {
    '@ant-design/icons': new Proxy({}, { get: (_target, name) => String(name) }),
    antd: { Table: 'Table', Tag: 'Tag', Typography: { Paragraph: 'Paragraph' } },
    './aiExecution.less': { default: {} },
    '@/utils/formatDateTime': { formatDisplayDateTime: (value) => value || '-' },
    './RecordDataEditor': { default: 'RecordDataEditor' },
    './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
    '@/services/labeling': {},
  });
  r.render();
  const [preview] = r.nodes('TimeSeriesWindowEditor');
  assert.equal(preview.props.path, '/projects/project-1/samples/sample-1/data');
  assert.equal(preview.props.readOnly, true);
  assert.equal(preview.props.result, windowResult);
  const column = r.nodes('Table')[0].props.columns.find((item) => item.title === '判定说明');
  assert.ok(column);
  assert.equal(text(column.render(null, first)), windowResult.notes);
  const longNote = column.render(null, second);
  assert.equal(text(longNote), second.windowResult.notes);
  assert.equal(longNote.props.ellipsis.rows, 3);
  assert.equal(longNote.props.ellipsis.expandable, 'collapsible');
  assert.equal(longNote.props.ellipsis.symbol(false), '展开');
  assert.equal(longNote.props.ellipsis.symbol(true), '收起');
  assert.equal(column.render(null, { ...first, windowResult: { ...windowResult, notes: ' ' } }), '暂无判定说明');
  assert.equal(column.render(null, { ...first, status: '执行失败' }), '—');
  assert.equal(text(column.render(null, { ...first, windowResult: undefined, rationale: '历史模型的说明' })), '历史模型的说明');
  r.dispose();
});
