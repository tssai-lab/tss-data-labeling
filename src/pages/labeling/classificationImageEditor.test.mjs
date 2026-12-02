import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('classification editor passes image to the shared canvas and owns label selection', () => {
  const changed = [];
  const Radio = Object.assign(() => {}, { Group: 'RadioGroup' });
  const runtime = renderHooks(
    new URL('./ClassificationImageEditor.tsx', import.meta.url),
    {
      imageUrl: 'blob:sample',
      labels: [{ id: 'normal', name: '正常' }, { id: 'defect', name: '缺陷' }],
      value: 'normal',
      onChange: (id) => changed.push(id),
    },
    {
      antd: { Radio, Space: 'Space' },
      './ImageCanvas': { default: 'ImageCanvas' },
      './annotationWorkspace.less': { default: {} },
    },
  );
  runtime.render();
  assert.equal(runtime.nodes('ImageCanvas')[0].props.imageUrl, 'blob:sample');
  assert.deepEqual(Array.from(runtime.nodes(Radio), (node) => node.props.value), ['normal', 'defect']);
  runtime.nodes('RadioGroup')[0].props.onChange({ target: { value: 'defect' } });
  assert.deepEqual(changed, ['defect']);
  runtime.dispose();
});
