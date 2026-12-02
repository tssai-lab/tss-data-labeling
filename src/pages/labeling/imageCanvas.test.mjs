import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('shared image canvas zooms and pans without task-specific labels', () => {
  const runtime = renderHooks(
    new URL('./ImageCanvas.tsx', import.meta.url),
    { imageUrl: 'blob:sample' },
    {
      antd: { Button: 'Button', Space: 'Space' },
      '@ant-design/icons': { MinusOutlined: 'MinusIcon', PlusOutlined: 'PlusIcon' },
      './annotationWorkspace.less': { default: {} },
    },
  );
  runtime.render();
  assert.equal(runtime.nodes('img')[0].props.src, 'blob:sample');
  runtime.nodes('Button').find((node) => node.props['aria-label'] === '放大图片').props.onClick();
  runtime.render();
  assert.equal(runtime.nodes('img')[0].props.style.width, '125%');
  const viewport = runtime.nodes('div').find((node) => node.props.onPointerDown);
  const position = { scrollLeft: 40, scrollTop: 20 };
  const ref = viewport.props.ref;
  ref.current = position;
  viewport.props.onPointerDown({ pointerType: 'mouse', button: 0, clientX: 100, clientY: 100, pointerId: 1, currentTarget: { setPointerCapture() {} } });
  viewport.props.onPointerMove({ clientX: 80, clientY: 90 });
  assert.deepEqual(position, { scrollLeft: 60, scrollTop: 30 });
  runtime.dispose();
});
