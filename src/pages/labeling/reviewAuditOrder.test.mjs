import assert from 'node:assert/strict';
import test from 'node:test';
import { renderHooks, flushHooks } from '../../../scripts/qa/render-hook-component.mjs';

test('核查记录按时间升序展示，加载更多后仍保持顺序并去重', async () => {
  const calls = [];
  const rows = [
    { auditId: 'c', createdAt: '2026-12-11T20:40:49+08:00' },
    { auditId: 'a', createdAt: '2026-12-11T19:37:29+08:00' },
    { auditId: 'b', createdAt: '2026-12-11T20:32:45+08:00' },
  ];
  const r = renderHooks(new URL('./ReviewAudit.tsx', import.meta.url), { submissionId: 's', revision: 1 }, {
    antd: { Alert: 'Alert', Button: 'Button', Table: 'Table' },
    '@/utils/formatDateTime': { formatDisplayDateTime: (value) => value },
    './resultDisplay': { sampleName: () => '样本' },
    '@/services/labeling': {
      describeLabelingError: (error) => error.message,
      labelingJson: async (path) => {
        calls.push(path);
        return path.includes('cursor=')
          ? { items: [rows[0], { auditId: 'd', createdAt: '2026-12-11T20:33:09+08:00' }], nextCursor: null }
          : { items: rows, nextCursor: 'next' };
      },
    },
  });
  const ids = () => Array.from(r.nodes('Table')[0].props.dataSource, (row) => row.auditId);
  try {
    r.render();
    r.nodes('details')[0].props.onToggle({ currentTarget: { open: true } });
    r.render(); await flushHooks(); r.render();
    assert.deepEqual(ids(), ['a', 'b', 'c']);
    r.nodes('Button')[0].props.onClick();
    r.render(); await flushHooks(); r.render();
    assert.deepEqual(ids(), ['a', 'b', 'd', 'c']);
    assert.equal(calls.length, 2);
    assert.match(calls[1], /cursor=next/);
    assert.equal(r.nodes('Button').length, 0);
  } finally { r.dispose(); }
});
