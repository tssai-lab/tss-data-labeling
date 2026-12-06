import assert from 'node:assert/strict';
import test from 'node:test';
import {
  renderHooks,
  flushHooks,
} from '../../../scripts/qa/render-hook-component.mjs';
import { sampleMatches } from './publishSamples.mjs';

test('names and source paths match case-insensitively with whitespace and nullable metadata', () => {
  assert.ok(
    sampleMatches(
      {
        metadata: { displayName: '订单 A' },
        sourcePath: 'supplier/ORDERS.xlsx#sheet-A#row-2',
      },
      ' orders.XLSX ',
    ),
  );
  assert.ok(
    sampleMatches(
      { metadata: { displayName: '订单 A' }, sourcePath: 'a' },
      '订单',
    ),
  );
  assert.equal(sampleMatches({ metadata: null }, 'order'), false);
});
for (const taskType of [
  'IMAGE_CLASSIFICATION',
  'TIME_SERIES',
  'STRUCTURED',
  'SEMI_STRUCTURED',
])
  test(`${taskType}: searching resets pagination and preserves selections outside the filter`, async () => {
    const input = Object.assign(() => {}, {
      Search: 'Search',
      TextArea: 'TextArea',
    });
    const r = renderHooks(
      new URL('./ParallelPublish.tsx', import.meta.url),
      {
        project: { projectId: 'p', status: 'OPEN', taskType },
        samples: [
          {
            sampleId: 'a',
            sourcePath: 'one/A.CSV',
            metadata: { displayName: '采购订单' },
          },
          {
            sampleId: 'b',
            sourcePath: 'two/b.json',
            metadata: { displayName: '供应商' },
          },
        ],
        reviews: [],
        specVersions: [],
        version: { specVersionId: 'v', versionNo: 1 },
        initialSelection: ['b'],
      },
      {
        antd: {
          Alert: 'Alert',
          Button: 'Button',
          Card: 'Card',
          Checkbox: 'Checkbox',
          Input: input,
          InputNumber: 'InputNumber',
          Select: 'Select',
          Space: 'Space',
          Steps: 'Steps',
          Table: 'Table',
          Tag: 'Tag',
          Typography: { Text: 'Text' },
        },
        './PackageDistribution': { default: 'PackageDistribution' },
        './workspaceUi.less': { default: {} },
        '@/services/labeling': {
          labelingJson: async () => [],
          describeLabelingError: (e) => e.message,
        },
        '@/services/labelingOwner': { ownerApi: { agents: async () => [] } },
        '@/services/nativeLabeling': { collectPages: async () => [] },
      },
    );
    r.render();
    await flushHooks();
    r.render();
    r.nodes('Table')[0].props.pagination.onChange(2, 5);
    r.render();
    r.nodes('Search')[0].props.onChange({ target: { value: ' A.csv ' } });
    r.render();
    let table = r.nodes('Table')[0];
    assert.equal(table.props.pagination.current, 1);
    assert.equal(table.props.dataSource.length, 1);
    assert.equal(table.props.dataSource[0].sampleId, 'a');
    assert.deepEqual(Array.from(table.props.rowSelection.selectedRowKeys), [
      'b',
    ]);
    table.props.rowSelection.columnTitle.props.onChange({
      target: { checked: true },
    });
    r.render();
    table = r.nodes('Table')[0];
    assert.deepEqual(
      Array.from(table.props.rowSelection.selectedRowKeys).sort(),
      ['a', 'b'],
    );
    r.nodes('Search')[0].props.onSearch('');
    r.render();
    assert.equal(r.nodes('Table')[0].props.dataSource.length, 2);
    r.dispose();
  });
for (const count of [1, 5, 6])
  test(`package distribution displays at most five packages (${count})`, () => {
    const counts = Array.from({ length: count }, (_, index) =>
      index === count - 1 ? 1 : 5,
    );
    const r = renderHooks(
      new URL('./PackageDistribution.tsx', import.meta.url),
      { counts, people: 2 },
      {
        antd: {
          Popover: 'Popover',
          Space: 'Space',
          Table: 'Table',
          Tag: 'Tag',
          Typography: { Text: 'Text' },
        },
      },
    );
    r.render();
    assert.equal(r.nodes('Tag').length, Math.min(count, 5));
    assert.equal(r.nodes('button').length, count > 5 ? 1 : 0);
    const detail = r.nodes('Popover')[0].props.content;
    assert.equal(detail.props.dataSource.length, count);
    assert.equal(detail.props.dataSource[0].people, 2);
    r.dispose();
  });
