import assert from 'node:assert/strict';
import test from 'node:test';
import {
  flushHooks,
  renderHooks,
} from '../../../scripts/qa/render-hook-component.mjs';

test('native time-series completion advances only after server save', async () => {
  const items = [
    { sampleId: 'one', draftRevision: 0 },
    { sampleId: 'two', draftRevision: 0 },
  ];
  let fail = false;
  const r = renderHooks(
    new URL('./NativeAssignment.tsx', import.meta.url),
    {},
    {
      '@ant-design/icons': {
        LeftOutlined: 'Left',
        RightOutlined: 'Right',
        UnorderedListOutlined: 'List',
      },
      '@umijs/max': {
        history: { block: () => () => {}, push() {} },
        Link: 'Link',
        useParams: () => ({ assignmentId: 'a' }),
      },
      antd: {
        Alert: 'Alert',
        Button: 'Button',
        Checkbox: 'Checkbox',
        Drawer: 'Drawer',
        Empty: { PRESENTED_IMAGE_SIMPLE: 'empty' },
        Input: { Search: 'Search', TextArea: 'TextArea' },
        Modal: { confirm() {} },
        Select: 'Select',
        Space: 'Space',
        Spin: 'Spin',
        Tag: 'Tag',
        Typography: { Text: 'Text', Title: 'Title', Paragraph: 'Paragraph' },
      },
      '@/services/labeling': {
        describeLabelingError: (e) => e.message,
        operationKey: () => 'key',
        post: async () => ({}),
        labelingJson: async (_path, options) => {
          if (!options?.method)
            return {
              specification: {
                templateId: 'time-series-window',
                schemaVersion: 'time-series-window-v2',
                editorKey: 'time-series-window-editor',
                resultFormat: 'time-series-window-v2',
                templateVersion: '2.0.0',
                labels: [{ id: 'normal', name: '正常' }],
              },
              items,
              status: 'OPEN',
            };
          if (fail) throw new Error('保存失败');
          const body = JSON.parse(options.body);
          return {
            assignmentRevision: 1,
            revision: 1,
            explicitDone: body.explicitDone,
            result: body.result,
          };
        },
      },
      '@/utils/formatDateTime': { formatDisplayDateTime: () => '' },
      './annotationWorkspace.less': { default: {} },
      './assignment': { default: 'LegacyAssignment' },
      './FrozenResultEditor': { default: 'WindowEditor' },
      './TimeSeriesWindowEditor': { default: 'WindowEditor' },
      './RecordDataEditor': { default: 'RecordEditor' },
      './RecordEditorRegistry': { recordEditor: () => undefined },
      './WorkspaceLayout': { default: 'WorkspaceLayout' },
    },
  );
  r.render();
  await flushHooks();
  r.render();
  assert.equal(r.nodes('WindowEditor').length, 1);
  assert.equal(r.nodes('RecordEditor').length, 0);
  assert.match(
    r.nodes('WindowEditor')[0].props.path,
    /\/assignments\/a\/samples\/one\/data$/,
  );
  await r.nodes('WindowEditor')[0].props.onSave({ windows: [] }, false);
  r.render();
  assert.match(r.nodes('WindowEditor')[0].props.path, /\/samples\/one\/data$/);
  fail = true;
  await assert.rejects(
    r.nodes('WindowEditor')[0].props.onSave({ windows: [] }, true),
  );
  r.render();
  assert.match(r.nodes('WindowEditor')[0].props.path, /\/samples\/one\/data$/);
  fail = false;
  await r.nodes('WindowEditor')[0].props.onSave({ windows: [] }, true);
  r.render();
  assert.match(r.nodes('WindowEditor')[0].props.path, /\/samples\/two\/data$/);
  await r.nodes('WindowEditor')[0].props.onSave({ windows: [] }, true);
  r.render();
  assert.match(r.nodes('WindowEditor')[0].props.path, /\/samples\/two\/data$/);
  r.dispose();
});
