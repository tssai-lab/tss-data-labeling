import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('项目五步使用原生按钮导航，当前步骤不重复跳转，切换仍交由父级校验', () => {
  const changed = [], clicked = [];
  const props = {
    activeKey: 'review',
    items: ['data', 'settings', 'publish', 'review', 'outcome'].map((key) => ({ key, label: key })),
    onChange: (key) => changed.push(key), onTabClick: (key) => clicked.push(key),
  };
  const r = renderHooks(new URL('./ProjectFlowNavigation.tsx', import.meta.url), props, {
    './ProjectFlowNavigation.module.less': { default: {} },
  });
  try {
    for (let i = 0; i < 100; i++) r.render();
    assert.equal(r.nodes('nav')[0].props['aria-label'], '项目流程');
    const buttons = r.nodes('button');
    assert.equal(buttons.length, 5);
    assert.equal(buttons[3].props['aria-current'], 'step');
    buttons[3].props.onClick();
    assert.deepEqual(changed, []);
    buttons[4].props.onClick();
    assert.deepEqual(changed, ['outcome']);
    assert.deepEqual(clicked, ['review', 'outcome']);
    props.activeKey = 'outcome'; r.render();
    assert.equal(r.nodes('button')[4].props['aria-current'], 'step');
  } finally { r.dispose(); }
});
