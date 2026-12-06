import assert from 'node:assert/strict';
import test from 'node:test';
import {
  flushHooks,
  renderHooks,
} from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) =>
  (node?.props?.children || [])
    .map((child) => (typeof child === 'object' ? text(child) : child))
    .join('');
const buttons = (r, label) =>
  r.nodes('Button').find((node) => text(node).includes(label));

test('review uses project filenames, preserves the selected sample on refresh, and protects navigation', async () => {
  const rows = [
    { sampleId: 'a', result: {} },
    { sampleId: 'b', result: {} },
  ];
  let permit = true,
    refreshed = 0;
  const input = Object.assign(() => {}, { TextArea: 'TextArea' });
  const r = renderHooks(
    new URL('./NativeReview.tsx', import.meta.url),
    {
      project: {
        projectId: 'p',
        status: 'OPEN',
        specVersions: [{ specVersionId: 'v' }],
      },
      samples: [
        { sampleId: 'a', sourcePath: 'folder/one.jpg', metadata: {} },
        { sampleId: 'b', sourcePath: 'folder/two.jpg', metadata: {} },
      ],
      submissions: [{ submissionId: 'sub' }],
      run: async (fn) => fn(),
      refresh: () => {
        refreshed++;
      },
      rework() {},
      busy: false,
      onGuard() {},
      onAiResultsChange: async () => {},
    },
    {
      '@ant-design/icons': {
        LeftOutlined: 'LeftIcon',
        RightOutlined: 'RightIcon',
        ReloadOutlined: 'ReloadIcon',
      },
      antd: {
        Alert: 'Alert',
        Button: 'Button',
        Card: 'Card',
        Empty: Object.assign(() => {}, { PRESENTED_IMAGE_SIMPLE: 'empty' }),
        Input: input,
        Select: 'Select',
        Space: 'Space',
        Spin: 'Spin',
        Tag: 'Tag',
        Typography: { Paragraph: 'Paragraph' },
      },
      './workspaceUi.less': { default: {} },
      './ProjectSampleEditor': { default: 'ProjectSampleEditor' },
      './ReviewAudit': { default: 'ReviewAudit' },
      './AiDemoReview': { default: 'AiDemoReview' },
      '@/services/labeling': {
        labelingJson: async (path) =>
          path.endsWith('/review')
            ? { items: [] }
            : { items: rows, specVersionId: 'v' },
        describeLabelingError: (e) => e.message,
      },
      '@/services/projectCompatibility.mjs': { hasProjectAnswer: () => true },
      '@/utils/formatDateTime': { formatDisplayDateTime: () => '-' },
    },
  );
  r.render();
  await flushHooks();
  r.render();
  assert.ok(r.nodes('button').some((node) => text(node).includes('one.jpg')));
  r.nodes('ProjectSampleEditor')[0].props.onGuard(() => permit);
  permit = false;
  buttons(r, '下一张').props.onClick();
  r.render();
  assert.equal(r.nodes('ProjectSampleEditor')[0].props.sampleId, 'a');
  permit = true;
  r.nodes('TextArea')[0].props.onChange({ target: { value: '保留样本一的原因' } });
  r.render();
  buttons(r, '下一张').props.onClick();
  r.render();
  assert.equal(r.nodes('ProjectSampleEditor')[0].props.sampleId, 'b');
  const listCard = r
    .nodes('Card')
    .find((node) => node.props.title === '样本列表');
  listCard.props.extra.props.children
    .find((node) => node.props['aria-label'] === '刷新结果')
    .props.onClick();
  r.render();
  await flushHooks();
  r.render();
  assert.equal(r.nodes('ProjectSampleEditor')[0].props.sampleId, 'b');
  assert.equal(refreshed, 1);
  assert.equal(r.nodes('TextArea')[0].props.value, '');
  buttons(r, '上一张').props.onClick();
  r.render();
  assert.equal(r.nodes('TextArea')[0].props.value, '保留样本一的原因');
  r.dispose();
});
