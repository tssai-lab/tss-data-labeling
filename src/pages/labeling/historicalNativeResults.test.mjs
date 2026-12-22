import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) => (node?.props?.children || []).map((child) =>
  typeof child === 'object' ? text(child) : child).join('');
const primitives = {
  Alert: 'Alert', Button: 'Button', Card: 'Card', Empty: 'Empty', Input: { TextArea: 'TextArea' }, InputNumber: 'InputNumber', Modal: 'Modal', Select: 'Select',
  Space: 'Space', Spin: 'Spin', Table: 'Table', Tag: 'Tag',
  Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' },
};
const start = Date.parse('2026-09-26T00:00:00+08:00');
const hour = 3_600_000;
const results = [
  { schemaVersion: '1.0.0', windows: [
    { id: 'one', kind: 'INTERVAL', startTime: start + 3 * hour, endTime: start + 6 * hour, labelId: 'normal' },
    { id: 'two', kind: 'INTERVAL', startTime: start + 15 * hour, endTime: start + 18 * hour, labelId: 'abnormal' },
  ] },
  { schemaVersion: '1.0.0', windows: [
    { id: 'other', kind: 'INTERVAL', startTime: start + 4 * hour, endTime: start + 7 * hour, labelId: 'abnormal' },
  ] },
];
const labels = [{ id: 'normal', name: '历史正常' }, { id: 'abnormal', name: '历史异常' }];
const curve = {
  stationKey: 'ST-0400', dateLocal: '2026-09-26',
  series: { time: Array.from({ length: 24 }, (_, index) => start + index * hour),
    value: Array.from({ length: 24 }, (_, index) => index) },
};

async function checkWindows(props, expected) {
  const r = renderHooks(new URL('./TimeSeriesWindowEditor.tsx', import.meta.url), props, {
    antd: primitives,
    '@/services/annotationId.mjs': { annotationId: () => 'unused' },
    '@/services/labeling': { labelingJson: async () => curve, describeLabelingError: (error) => error.message },
    './EnergyReferencePanel': { default: () => null },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
  });
  try {
    r.render(); await flushHooks(); r.render();
    const rectangles = r.nodes('rect').filter((node) => node.props['aria-label'] === '已添加标注区间');
    assert.equal(rectangles.length, expected.windows.length);
    rectangles.forEach((node, index) => {
      const window = expected.windows[index];
      const width = (window.endTime - window.startTime) / (24 * hour) * 808;
      assert.ok(Math.abs(node.props.width - width) < 1e-8);
    });
    for (const window of expected.windows) {
      assert.ok(r.nodes('Tag').some((node) => text(node) === labels.find((label) => label.id === window.labelId).name));
    }
    assert.equal(r.nodes('svg')[0].props.onPointerDown, undefined);
    assert.equal(r.nodes('Button').some((node) => /保存|删除/.test(text(node))), false);
  } finally { r.dispose(); }
}

for (const wrapped of [false, true]) {
  test(`历史时序结果${wrapped ? '带结果外层' : '直接返回'}时显示窗口，切换标注员显示各自范围和冻结标签`, async () => {
    const entries = results.map((result, index) => ({
      submissionId: `submission-${index}`, annotatorName: index ? 'admin01' : 'user02',
      submittedAt: '2026-12-13T00:00:00Z', versionNo: index + 1,
      templateId: 'energy-time-series', templateVersion: '1.0.0', labels,
      instructions: `历史说明${index}`, result: wrapped ? { result } : result,
    }));
    const before = JSON.stringify(entries);
    const r = renderHooks(new URL('./HistoryAnnotation.tsx', import.meta.url), {
      assignmentId: 'rework', sampleId: 'sample', entries,
    }, {
      antd: primitives,
      '@/utils/formatDateTime': { formatDisplayDateTime: (value) => value },
      './ClassificationImageEditor': { default: 'ImageEditor' },
      './MultilabelImageEditor': { default: 'MultilabelEditor' },
      './TimeSeriesWindowEditor': { default: 'WindowEditor' },
      './RecordDataEditor': { default: 'RecordEditor' },
    });
    try {
      r.render(); r.render();
      r.nodes('Button')[0].props.onClick(); r.render();
      for (const index of [0, 1, 0]) {
        r.nodes('Select')[0].props.onChange(`submission-${index}`); r.render();
        const editor = r.nodes('WindowEditor')[0];
        assert.deepEqual(editor.props.result, results[index]);
        assert.equal(editor.props.readOnly, true);
        assert.equal(editor.props.onSave, undefined);
        assert.equal(editor.props.instructions, `历史说明${index}`);
        await checkWindows(editor.props, results[index]);
      }
      assert.equal(JSON.stringify(entries), before);
      r.nodes('Modal')[0].props.onCancel(); r.render();
      assert.equal(r.nodes('WindowEditor').length, 0);
    } finally { r.dispose(); }
  });
}

for (const [templateId, mode] of [['structured-entity-extraction', 'entity'], ['semi-structured-relation-annotation', 'relation']]) {
  test(`历史 ${templateId} 同样读取直接返回的实体、关系和备注`, () => {
    const result = { schemaVersion: 'record-v1', entities: [{ id: 'person', path: '/text', start: 0, end: 2, labelId: 'person' }],
      relations: [{ from: 'entity:person', to: 'field:/company', labelId: 'works-for' }], notes: '历史备注' };
    const r = renderHooks(new URL('./HistoryAnnotation.tsx', import.meta.url), {
      assignmentId: 'rework', sampleId: 'record', entries: [{
        submissionId: 'old', templateId, resultSchemaId: 'record-v1', result,
        labels: [{ id: 'works-for', name: '任职于' }], editorConfig: { entityLabels: [{ id: 'person', name: '人员' }] },
      }],
    }, {
      antd: primitives,
      '@/utils/formatDateTime': { formatDisplayDateTime: () => '' },
      './ClassificationImageEditor': { default: 'ImageEditor' }, './MultilabelImageEditor': { default: 'MultilabelEditor' },
      './TimeSeriesWindowEditor': { default: 'WindowEditor' }, './RecordDataEditor': { default: 'RecordEditor' },
    });
    try {
      r.render(); r.render(); r.nodes('Button')[0].props.onClick(); r.render();
      const editor = r.nodes('RecordEditor')[0];
      assert.equal(editor.props.mode, mode);
      assert.deepEqual(editor.props.result, result);
      assert.equal(editor.props.readOnly, true);
      assert.equal(editor.props.onSave, undefined);
    } finally { r.dispose(); }
  });
}

for (const wrapped of [false, true]) {
  for (const [format, editorName] of [
    ['energy-time-series-v1', 'WindowEditor'],
    ['structured-entity-result-v1', 'RecordEditor'],
    ['semi-structured-relation-result-v1', 'RecordEditor'],
  ]) {
    test(`已提交 ${format} 的原始和修订结果${wrapped ? '带结果外层' : '直接返回'}时均可查看`, async () => {
      const original = editorName === 'WindowEditor' ? results[0] : {
        schemaVersion: 'record-v1', entities: [{ id: 'person', path: '/text', start: 0, end: 2, labelId: 'person' }], relations: [],
      };
      const modified = editorName === 'WindowEditor' ? results[1] : { ...original, notes: '需求方修订备注' };
      const envelope = (result) => wrapped ? { result } : result;
      const r = renderHooks(new URL('./NativeSubmission.tsx', import.meta.url), {}, {
        antd: primitives,
        '@umijs/max': { Link: 'Link', useParams: () => ({ submissionId: 'submitted' }) },
        '@/utils/formatDateTime': { formatDisplayDateTime: () => '' },
        '@/services/labeling': {
          describeLabelingError: (error) => error.message,
          labelingJson: async (path) => path === '/me' ? { actorId: 'worker' } : path.endsWith('/review') ? {
            items: [{ sampleId: 'sample', action: 'MODIFY', result: envelope(modified) }],
          } : {
            submittedBy: 'worker', assignmentId: 'old-assignment', projectId: 'project',
            specification: { labels, templateVersion: '1.0.0', resultSchemaId: 'record-v1', editorConfig: {} },
            items: [{ sampleId: 'sample', sourcePath: 'ST-0400', resultFormat: format, result: envelope(original) }],
          },
        },
        './SubmissionIdentity': { default: 'SubmissionIdentity' },
        './submission': { default: 'LegacySubmission' },
        './WorkspaceLayout': { default: 'WorkspaceLayout' },
        './TimeSeriesWindowEditor': { default: 'WindowEditor' },
        './RecordDataEditor': { default: 'RecordEditor' },
      });
      try {
        r.render(); await flushHooks(); r.render();
        assert.deepEqual(r.nodes(editorName)[0].props.result, original);
        assert.equal(r.nodes(editorName)[0].props.readOnly, true);
        assert.equal(r.nodes(editorName)[0].props.onSave, undefined);
        if (editorName === 'WindowEditor') await checkWindows(r.nodes(editorName)[0].props, original);
        r.nodes('Select').find((node) => node.props['aria-label'] === '结果版本').props.onChange('corrected'); r.render();
        assert.deepEqual(r.nodes(editorName)[0].props.result, modified);
        if (editorName === 'WindowEditor') await checkWindows(r.nodes(editorName)[0].props, modified);
        r.nodes('Select').find((node) => node.props['aria-label'] === '结果版本').props.onChange('original'); r.render();
        assert.deepEqual(r.nodes(editorName)[0].props.result, original);
      } finally { r.dispose(); }
    });
  }
}

for (const templateId of ['image-classification', 'image-multilabel']) {
  test(`历史 ${templateId} 的已选标签继续保留且只读`, () => {
    const result = templateId === 'image-classification' ? { labelId: 'normal' } : { labelIds: ['normal', 'abnormal'] };
    const r = renderHooks(new URL('./HistoryAnnotation.tsx', import.meta.url), {
      assignmentId: 'rework', sampleId: 'image', imageUrl: 'blob:image',
      entries: [{ submissionId: 'old', templateId, result, labels }],
    }, {
      antd: primitives, '@/utils/formatDateTime': { formatDisplayDateTime: () => '' },
      './ClassificationImageEditor': { default: 'ImageEditor' }, './MultilabelImageEditor': { default: 'MultilabelEditor' },
      './TimeSeriesWindowEditor': { default: 'WindowEditor' }, './RecordDataEditor': { default: 'RecordEditor' },
    });
    try {
      r.render(); r.render(); r.nodes('Button')[0].props.onClick(); r.render();
      const editor = r.nodes(templateId === 'image-classification' ? 'ImageEditor' : 'MultilabelEditor')[0];
      assert.deepEqual(editor.props.value, result.labelId || result.labelIds);
      assert.equal(editor.props.disabled, true);
    } finally { r.dispose(); }
  });
}
