import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScriptModule } from '../../../scripts/qa/load-typescript-module.mjs';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

const { energyDataIssues, energyHistoryCoverage } = loadTypeScriptModule(new URL('./energyDataIssues.ts', import.meta.url));
const start = Date.parse('2026-10-01T00:00:00+08:00');
const sample = () => ({ series: { time: Array.from({ length: 24 }, (_, h) => start + h * 3600000),
  value: Array.from({ length: 24 }, (_, h) => h + 1) }, dailyKwh: 300,
  historySummary: { status: 'READY', dailyDays: 30, hourlyDays: 30, dailyMedian: 300, hourlyP5: 0, hourlyP99: 100 } });

test('完整有效数据无数据警告，零能耗保留为有效数值', () => {
  assert.equal(energyDataIssues(sample()).length, 0);
  const zero = sample(); zero.series.value.fill(0); zero.dailyKwh = 0;
  assert.equal(energyDataIssues(zero).length, 0);
});

test('历史不足显示实际天数及人工AI共同限制，完整覆盖但零基线单独提示', () => {
  const input = sample(); input.historySummary.dailyDays = 5; input.historySummary.hourlyDays = 4;
  const issue = energyDataIssues(input).find((item) => item.code === 'HISTORY_INSUFFICIENT');
  assert.match(issue.message, /5\/30天/); assert.match(issue.message, /4\/30天/);
  assert.match(issue.detail, /人工和AI/); assert.match(issue.detail, /不能直接认定正常/);
  input.historySummary.dailyDays = input.historySummary.hourlyDays = 30;
  input.historySummary.dailyMedian = 0;
  assert.ok(energyDataIssues(input).some((item) => item.code === 'ZERO_BASELINE'));
  assert.ok(!energyDataIssues(input).some((item) => item.code === 'HISTORY_INSUFFICIENT'));
  assert.equal(energyHistoryCoverage(undefined), '未提供');
  assert.equal(energyHistoryCoverage(0), '0/30天');
});

test('缺测显示时点及影响，保留标记数据缺失的操作能力', () => {
  const input = sample(); input.series.value[3] = input.series.value[7] = null;
  const issues = energyDataIssues(input);
  const missing = issues.find((item) => item.code === 'MISSING_READINGS');
  assert.match(missing.message, /2个小时/); assert.match(missing.detail, /03:00、07:00/);
  assert.ok(!issues.some((item) => item.severity === 'error'));
  input.series.value.fill(null);
  assert.match(energyDataIssues(input).find((item) => item.code === 'MISSING_READINGS').message, /无法判断当天负荷形态/);
});

test('负值和日小时对账异常明确提示，缺少总量和分位数也显示具体原因', () => {
  const input = sample(); input.series.value[2] = -1; input.dailyKwh = 1000;
  assert.ok(energyDataIssues(input).some((item) => item.code === 'NEGATIVE_READINGS'));
  assert.ok(energyDataIssues(input).some((item) => item.code === 'DAILY_HOURLY_MISMATCH'));
  input.dailyKwh = null; delete input.historySummary.hourlyP99;
  assert.ok(energyDataIssues(input).some((item) => item.code === 'DAILY_TOTAL_MISSING'));
  assert.ok(energyDataIssues(input).some((item) => item.code === 'HOURLY_BASELINE_INVALID'));
});

test('损坏结构明确区分小时数量、时间轴和非法数值，并阻止绘图', () => {
  const count = sample(); count.series.time.pop();
  assert.equal(energyDataIssues(count)[0].code, 'POINT_COUNT_INVALID');
  assert.match(energyDataIssues(count)[0].message, /时间轴23个/);
  const time = sample(); time.series.time[2] = time.series.time[1];
  assert.equal(energyDataIssues(time)[0].code, 'TIME_AXIS_INVALID');
  const value = sample(); value.series.value[2] = 'bad';
  assert.equal(energyDataIssues(value)[0].code, 'VALUE_INVALID');
  assert.equal(energyDataIssues({})[0].severity, 'error');
});

test('人工参考面板实际展示零基线警告，不受READY标志掩盖', () => {
  const input = sample(); input.historySummary.dailyMedian = 0;
  const runtime = renderHooks(new URL('./EnergyReferencePanel.tsx', import.meta.url), { input }, {
    antd: { Alert: 'Alert', Descriptions: 'Descriptions', Typography: { Paragraph: 'Paragraph' } },
  });
  try {
    runtime.render();
    assert.ok(runtime.nodes('Alert').some((node) => /中位数为0/.test(node.props.message)));
  } finally { runtime.dispose(); }
});

test('人工编辑器在数据损坏时展示具体错误并移除完成操作', async () => {
  const input = sample(); input.series.time.pop();
  const runtime = renderHooks(new URL('./TimeSeriesWindowEditor.tsx', import.meta.url), {
    path: '/broken', labels: [{ id: 'normal', name: '正常' }], onSave: async () => assert.fail('损坏数据不能保存'),
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Empty: 'Empty', Select: 'Select',
      Space: 'Space', Spin: 'Spin', Tag: 'Tag', Input: { TextArea: 'TextArea' }, InputNumber: 'InputNumber',
      Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    './EnergyReferencePanel': { default: 'EnergyReferencePanel' },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
    '@/services/annotationId.mjs': { annotationId: () => 'fixture' },
    '@/services/labeling': { describeLabelingError: (error) => error.message, labelingJson: async () => input },
  });
  try {
    runtime.render(); await flushHooks(); runtime.render();
    assert.ok(runtime.nodes('Alert').some((node) => /时间轴23个/.test(node.props.message)));
    assert.equal(runtime.nodes('Button').length, 0);
  } finally { runtime.dispose(); }
});

test('AI当前样本直接展示失败原因，四类均无需展开明细', () => {
  for (const taskType of ['TIME_SERIES', 'IMAGE_CLASSIFICATION', 'STRUCTURED', 'SEMI_STRUCTURED']) {
    const entry = { sampleId: 'failed', sourcePath: 'ST-0001', metadata: {}, batchId: 'batch', mediaType: 'application/json' };
    const runtime = renderHooks(new URL('./AiExecutionShowcase.tsx', import.meta.url), {
      project: { projectId: 'p', name: 'fixture', taskType }, samples: [entry],
      results: [{ sample: entry, label: '—', confidence: null, status: '执行失败', reason: '前30天历史不足：日值5/30天' }],
      progress: 100, running: false, modelName: 'fixture', instructions: '', executionStatus: 'FAILED',
    }, {
      antd: { Alert: 'Alert', Button: 'Button', Space: 'Space', Table: 'Table', Tag: 'Tag' },
      '@ant-design/icons': Object.fromEntries(['ArrowRightOutlined', 'CheckOutlined', 'LeftOutlined', 'LoadingOutlined',
        'RightOutlined', 'ScanOutlined'].map((name) => [name, name])),
      './presentation': { completePagination: () => ({}), specVersionName: () => '第1版' },
      './aiExecution.less': { default: {} },
      './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' },
      './RecordDataEditor': { default: 'RecordDataEditor' },
      './useAiSampleImage': { aiSampleName: (row) => row.sourcePath,
        useAiSampleImage: () => ({ imageUrl: '', loading: false }) },
      '@/services/aiCandidateLabel.mjs': { formatAiEntityMentions: () => '', formatAiRelationMentions: () => '' },
    });
    try {
      runtime.render();
      const alert = runtime.nodes('Alert').find((node) => node.props.message === '当前样本执行失败');
      assert.ok(alert, taskType);
      assert.match(JSON.stringify(alert.props.description), /5\/30天/);
    } finally { runtime.dispose(); }
  }
});
