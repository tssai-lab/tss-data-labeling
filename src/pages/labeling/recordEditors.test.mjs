import assert from 'node:assert/strict';
import test from 'node:test';
import { webcrypto } from 'node:crypto';
import {
  renderHooks,
  flushHooks,
} from '../../../scripts/qa/render-hook-component.mjs';
import { sourceSelection, sourceRanges } from './recordSource.mjs';

const text = (node) =>
  (node?.props?.children || [])
    .map((child) => (typeof child === 'object' ? text(child) : child))
    .join('');
const button = (runtime, label) =>
  runtime.nodes('Button').find((node) => text(node) === label);
const input = Object.assign(() => {}, { TextArea: 'TextArea' });
const ui = {
  Alert: 'Alert',
  Button: 'Button',
  Card: 'Card',
  Input: input,
  Select: 'Select',
  Space: 'Space',
  Spin: 'Spin',
  Tag: 'Tag',
  Typography: { Text: 'Text', Paragraph: 'Paragraph', Title: 'Title' },
};
const sample = {
  sampleId: 's',
  inputHash: 'hash',
  sourceResourceId: 'r',
  sourcePath: 'a.csv',
  sourceRow: 2,
  record: { name: 'Alice', city: '郑州' },
  columns: ['name', 'city'],
};
const labels = [
  { id: 'person', name: '人物' },
  { id: 'location', name: '地点' },
];
function editor(filename, props = {}) {
  const calls = [];
  const runtime = renderHooks(
    new URL(filename, import.meta.url),
    {
      path: '/assignments/a/samples/s/data',
      mode: 'entity',
      resultSchemaId: 'structured-entity-result@1.0.0',
      entityLabels: labels,
      onSave: async (...args) => calls.push(args),
      ...props,
    },
    {
      antd: ui,
      './recordWorkbench.less': { default: {} },
      './RecordTable': { default: 'RecordTable' },
      './DocumentViews': { default: 'DocumentViews' },
      '@/services/labeling': {
        labelingJson: async () => sample,
        describeLabelingError: (e) => e.message,
      },
    },
    { crypto: webcrypto, window: { confirm: () => true } },
  );
  return { runtime, calls };
}
test('field labels and persisted entity edits are independent and save a flat result with its input hash', async () => {
  const { runtime: r, calls } = editor('./RecordDataEditor.tsx', {
    result: {
      entities: [
        { id: 'old', path: '/city', start: 0, end: 2, labelId: 'location' },
      ],
      relations: [],
    },
  });
  r.render();
  await flushHooks();
  r.render();
  r.nodes('Select')
    .find((n) => n.props['aria-label'] === '实体类型 /name')
    .props.onChange('person');
  r.render();
  assert.equal(
    r.nodes('Select').find((n) => n.props['aria-label'] === '实体类型 /city')
      .props.value,
    undefined,
  );
  r.nodes('TextArea')
    .find((n) => n.props['aria-label'] === '字段内容 /name')
    .props.onSelect({ currentTarget: { selectionStart: 0, selectionEnd: 5 } });
  r.render();
  button(r, '标记所选实体').props.onClick();
  r.render();
  r.nodes('Select')
    .find((n) => n.props['aria-label'] === '修改实体标签 old')
    .props.onChange('person');
  r.render();
  await button(r, '保存草稿').props.onClick();
  await flushHooks();
  assert.equal(calls[0][0].entities.length, 2);
  assert.equal(
    calls[0][0].entities.find((e) => e.path === '/name').labelId,
    'person',
  );
  assert.equal(
    calls[0][0].entities.find((e) => e.id === 'old').labelId,
    'person',
  );
  assert.equal(calls[0][0].result, undefined);
  assert.equal(calls[0][2], 'hash');
  r.dispose();
});
test('range labels preserve row marks while editing only the selected cell range', async () => {
  const { runtime: r, calls } = editor('./StructuredRangeEditor.tsx', {
    resultSchemaId: 'structured-range-result@1.0.0',
    result: {
      marks: [{ id: 'row', scope: 'row', paths: [], labelId: 'person' }],
    },
  });
  r.render();
  await flushHooks();
  r.render();
  r.nodes('RecordTable')[0].props.onToggle('/name');
  r.render();
  r.nodes('RecordTable')[0].props.onToggle('/city');
  r.render();
  r.nodes('Select')
    .find((n) => n.props['aria-label'] === '范围标签')
    .props.onChange('location');
  r.render();
  button(r, '应用标签').props.onClick();
  r.render();
  const cell = r
    .nodes('Select')
    .find(
      (n) =>
        String(n.props['aria-label']).startsWith('修改范围标签 ') &&
        n.props['aria-label'] !== '修改范围标签 row',
    );
  cell.props.onChange('person');
  r.render();
  await button(r, '保存草稿').props.onClick();
  await flushHooks();
  const result = calls[0][0];
  assert.equal(result.marks.length, 2);
  assert.equal(result.marks[0].id, 'row');
  assert.deepEqual(Array.from(result.marks[1].paths), ['/city', '/name']);
  assert.equal(result.marks[0].labelId, 'person');
  assert.equal(calls[0][2], 'hash');
  r.dispose();
});
test('raw selections map complete escaped characters and reject syntax or cross-field selections', () => {
  const fields = [
    {
      path: '/name',
      rawStart: 8,
      rawEnd: 17,
      segments: [
        { rawStart: 9, rawEnd: 10, valueStart: 0, valueEnd: 1 },
        { rawStart: 10, rawEnd: 16, valueStart: 1, valueEnd: 2 },
      ],
    },
  ];
  assert.deepEqual(sourceSelection(fields, 9, 16), {
    path: '/name',
    start: 0,
    end: 2,
  });
  assert.throws(() => sourceSelection(fields, 11, 16), /同一字段/);
  assert.throws(() => sourceSelection(fields, 8, 17), /同一字段/);
  assert.deepEqual(sourceRanges(fields, { path: '/name', start: 1, end: 2 }), [
    { start: 10, end: 16 },
  ]);
});
