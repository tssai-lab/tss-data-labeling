import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('保存草稿后再次改标签仍应报告未保存修改', async () => {
  const ref = { current: null };
  const draft = { revision: 0, explicitDone: false, resultFormat: 'image-classification-v1', result: {} };
  const props = { ref, assignmentId: 'a', sampleId: 'one', specVersionId: 'v', imageUrl: 'blob:image',
    labels: [{ id: 'yes', name: '有飞机' }, { id: 'no', name: '无飞机' }],
    draft, reference: null, readOnly: false, instructions: '', onStateChange() {}, onError() {},
  };
  const r = renderHooks(new URL('./ClassificationEditorAdapter.tsx', import.meta.url), props, {
    antd: { Alert: 'Alert', Button: 'Button', Space: 'Space' },
    '@/services/labeling': { describeLabelingError: (error) => error.message },
    './ClassificationImageEditor': { default: 'Editor' },
    './annotationWorkspace.less': { default: {} },
  });
  r.props.onSave = async (input) => {
    r.props.draft = { ...draft, ...input, revision: 1, assignmentId: 'a', sampleId: 'one' };
    return r.props.draft;
  };
  const text = (node) => node.props.children.filter((child) => typeof child === 'string').join('');
  try {
    r.render(); r.render();
    r.nodes('Editor')[0].props.onChange('yes'); r.render();
    assert.equal(ref.current.getState().dirty, true);
    r.nodes('Button').find((node) => text(node) === '保存草稿').props.onClick();
    await flushHooks(); r.render(); r.render();
    assert.equal(ref.current.getState().dirty, false);
    r.nodes('Editor')[0].props.onChange('no');
    assert.equal(ref.current.getState().dirty, true);
    r.render();
    assert.equal(ref.current.getState().dirty, true);
  } finally { r.dispose(); }
});
