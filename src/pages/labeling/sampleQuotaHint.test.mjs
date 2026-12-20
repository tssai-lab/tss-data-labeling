import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const rows = ['IMAGE', 'TIME_SERIES', 'STRUCTURED', 'SEMI_STRUCTURED'].map((category, index) => ({
  category, limitSamples: 5000, usedSamples: (index + 1) * 10, remainingSamples: 5000 - (index + 1) * 10,
}));
const text = (node) => typeof node === 'string' ? node : (node?.props?.children || []).map(text).join('');

function setup(load, taskType = 'IMAGE_CLASSIFICATION') {
  const calls = [];
  const runtime = renderHooks(new URL('./SampleQuotaHint.tsx', import.meta.url), { taskType, revision: 0 }, {
    antd: { Typography: { Text: 'Text' } },
    '@/services/labelingSampleQuotas': { getSampleQuotas: (signal) => { calls.push(signal); return load(calls.length); } },
  });
  return { runtime, calls };
}

test('每个标注类型只显示当前大类的一句灰色额度提示，图像子类型共享额度', async () => {
  for (const [taskType, name, remaining] of [
    ['IMAGE_CLASSIFICATION', '图像', '4,990'], ['IMAGE_MULTILABEL', '图像', '4,990'],
    ['COMPUTER_VISION', '图像', '4,990'], ['TIME_SERIES', '时序', '4,980'],
    ['TIMESERIES_ANNOTATION', '时序', '4,980'], ['STRUCTURED', '结构化', '4,970'], ['SEMI_STRUCTURED', '半结构化', '4,960'],
  ]) {
    const { runtime: r } = setup(async () => rows, taskType);
    try {
      r.render(); await flushHooks(); r.render();
      assert.equal(r.nodes('Text').length, 1);
      const hint = r.nodes('Text')[0];
      assert.equal(hint.props.type, 'secondary');
      assert.equal(text(hint), `本账号${name}类共 5,000 条额度，剩余 ${remaining} 条，同类项目共用。`);
      assert.equal(r.nodes('Card').length, 0);
      assert.equal(r.nodes('Progress').length, 0);
      assert.equal(r.nodes('Button').length, 0);
    } finally { r.dispose(); }
  }
});

test('未配置额度的账号和旧版服务不显示提示，未知类别不请求或虚构额度', async () => {
  for (const value of ['unlimited', 'legacy', 'missing-category', 'unknown-category']) {
    const { runtime: r, calls } = setup(async () => {
      if (value === 'legacy') throw { status: 404 };
      return value === 'missing-category' ? rows.slice(1) : value === 'unknown-category' ? rows : [];
    }, value === 'unknown-category' ? 'UNKNOWN' : 'IMAGE_CLASSIFICATION');
    try {
      r.render(); await flushHooks(); r.render();
      assert.equal(r.nodes('Text').length, 0);
      if (value === 'unknown-category') assert.equal(calls.length, 0);
    } finally { r.dispose(); }
  }
});

test('查询失败只显示一句文字，零剩余量也不会出现提示框或进度条', async () => {
  for (const failure of [false, true]) {
    const { runtime: r } = setup(async () => {
      if (failure) throw new Error('连接失败');
      return [{ ...rows[0], usedSamples: 5000, remainingSamples: 0 }];
    });
    try {
      r.render(); await flushHooks(); r.render();
      assert.equal(r.nodes('Text').length, 1);
      assert.equal(text(r.nodes('Text')[0]), failure
        ? '当前类别的剩余额度暂时无法读取，请重新打开导入窗口重试。'
        : '本账号图像类共 5,000 条额度，剩余 0 条，同类项目共用。');
      assert.equal(r.nodes('Alert').length, 0);
      assert.equal(r.nodes('Progress').length, 0);
    } finally { r.dispose(); }
  }
});

test('生成样本后重新查询余额，切换类别不会短暂显示旧提示或被旧响应覆盖', async () => {
  let finish;
  const { runtime: r, calls } = setup((call) => call === 1 ? new Promise((resolve) => { finish = resolve; })
    : Promise.resolve(rows.map((row) => ({ ...row, usedSamples: call * 100, remainingSamples: 5000 - call * 100 }))));
  try {
    r.render(); await flushHooks(); r.render();
    r.props.taskType = 'SEMI_STRUCTURED'; r.render(); await flushHooks(); r.render();
    assert.equal(calls[0].aborted, true);
    finish(rows); await flushHooks(); r.render();
    assert.ok(text(r.nodes('Text')[0]).includes('半结构化类共 5,000 条额度，剩余 4,800 条'));
    r.props.revision = 1; r.render();
    assert.equal(r.nodes('Text').length, 0);
    await flushHooks(); r.render();
    assert.ok(text(r.nodes('Text')[0]).includes('剩余 4,700 条'));
    r.dispose();
    assert.equal(calls.at(-1).aborted, true);
  } finally { r.dispose(); }
});

test('四类数据只在打开导入抽屉时挂载额度提示，关闭后移除，样本变化可触发余额更新', async () => {
  for (const taskType of ['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL', 'TIME_SERIES', 'STRUCTURED', 'SEMI_STRUCTURED']) {
    const sample = { sampleId: 'sample', sourcePath: 'sample', metadata: {}, mediaType: 'application/json' };
    const r = renderHooks(new URL('./NativeDataPreparation.tsx', import.meta.url), {
      project: { projectId: 'project', status: 'DRAFT', taskType, templateId: taskType === 'TIME_SERIES' ? 'time-series-window' : undefined, specVersions: [] },
      samples: [sample], resources: [], refresh() {}, onMappingComplete() {}, busy: false, run: async (action) => action(),
    }, {
      antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Checkbox: 'Checkbox', Drawer: 'Drawer',
        Form: { Item: 'FormItem' }, Image: 'Image', Input: { Search: 'Search' }, Select: 'Select', Space: 'Space', Spin: 'Spin', Table: 'Table',
        Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' } },
      '@/services/archiveImport.mjs': { imageImportAdapter: () => ({}) },
      '@/services/labeling': { labelingJson: async () => [], describeLabelingError: (error) => error.message },
      '@/services/nativeLabeling': { categoryOf: () => 'Computer Vision', collectPages: async () => [] },
      '@/utils/formatDateTime': { formatDisplayDateTime: String },
      './ArchiveImportPanel': { default: 'ArchiveImportPanel' }, './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
      './TimeSeriesWindowEditor': { default: 'TimeSeriesWindowEditor' }, './SampleQuotaHint': { default: 'SampleQuotaHint' },
      './index.less': { default: {} },
    }, { window: { addEventListener() {}, removeEventListener() {}, confirm: () => true } });
    const openImport = () => r.nodes('Card').find((node) => typeof node.props.title === 'string'
      && node.props.title.startsWith('标注样本')).props.extra.props.children.find((node) => node?.type === 'Button').props.onClick();
    try {
      r.render(); await flushHooks(); r.render();
      assert.equal(r.nodes('SampleQuotaHint').length, 0);
      openImport(); r.render();
      const drawer = r.nodes('Drawer').find((node) => node.props.title === '导入与样本生成');
      assert.equal(drawer.props.open, true);
      assert.equal(r.nodes('SampleQuotaHint').length, 1);
      assert.equal(r.nodes('SampleQuotaHint')[0].props.taskType, taskType);
      assert.equal(r.nodes('SampleQuotaHint')[0].props.revision, 1);
      r.props.samples = [sample, { ...sample, sampleId: 'second' }]; r.render();
      assert.equal(r.nodes('SampleQuotaHint')[0].props.revision, 2);
      drawer.props.onClose(); r.render();
      assert.equal(r.nodes('SampleQuotaHint').length, 0);
      openImport(); r.render();
      assert.equal(r.nodes('SampleQuotaHint').length, 1);
    } finally { r.dispose(); }
  }
});
