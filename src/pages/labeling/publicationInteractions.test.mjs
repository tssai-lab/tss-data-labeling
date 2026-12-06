import assert from 'node:assert/strict';
import test from 'node:test';
import {
  renderHooks,
  flushHooks,
} from '../../../scripts/qa/render-hook-component.mjs';

const text = (node) =>
  (node?.props?.children || [])
    .map((child) => (typeof child === 'object' ? text(child) : child))
    .join('');
function createFlow({ taskType = 'STRUCTURED', rework } = {}) {
  const samples = ['a', 'b', 'outside'].map((sampleId) => ({
    sampleId,
    sourcePath: `folder/${sampleId}.csv`,
    metadata: { displayName: sampleId === 'a' ? 'Orders' : 'Other' },
  }));
  const calls = [],
    selections = [];
  const r = renderHooks(
    new URL('./ParallelPublish.tsx', import.meta.url),
    {
      project: { projectId: 'p', taskType, status: 'OPEN' },
      samples,
      version: { specVersionId: 'v', versionNo: 1 },
      specVersions: [],
      reviews: [],
      rework,
      refresh() {},
      onVersionChange() {},
      onExecutions() {},
      onOpenExecution() {},
    },
    {
      antd: {
        Alert: 'Alert',
        Button: 'Button',
        Card: 'Card',
        Checkbox: 'Checkbox',
        Input: { Search: 'Search', TextArea: 'TextArea' },
        InputNumber: 'InputNumber',
        Select: 'Select',
        Space: 'Space',
        Steps: 'Steps',
        Table: 'Table',
        Tag: 'Tag',
        Typography: { Text: 'Text' },
      },
      '@/services/labeling': {
        describeLabelingError: (e) => e.message,
        operationKey: () => `key-${calls.length}-${selections.length}`,
        labelingJson: async () => [],
        post: async (path, body, key) => {
          calls.push({ path, body, key });
          return {
            publicationGroupId: 'group',
            humanPlan: body.human ? { packages: [] } : null,
            executions: [],
            specVersionId: 'v',
          };
        },
      },
      '@/services/labelingOwner': {
        ownerApi: {
          agents: async () => [
            { agentId: 'yes', enabled: true, supportsReference: true },
            { agentId: 'no', enabled: true, supportsReference: false },
          ],
          select: async (_p, body) => {
            selections.push(body);
            return { selectionId: 's', expiresAt: '2099-01-01' };
          },
        },
      },
      '@/services/nativeLabeling': {
        collectPages: async (path) =>
          path.includes('/results?')
            ? samples.map((s) => ({ ...s, reviewRevision: 2 }))
            : selections.at(-1).items,
      },
      './workspaceUi.less': { default: {} },
    },
  );
  const button = (label) => r.nodes('Button').find((n) => text(n) === label);
  return { r, calls, selections, button };
}

test('publish search preserves selection and select-all changes only matching rows', () => {
  const { r } = createFlow();
  r.render();
  r.nodes('Table')[0].props.rowSelection.onChange(['b']);
  r.render();
  r.nodes('Search')[0].props.onChange({ target: { value: '  orders  ' } });
  r.render();
  r.nodes('Table')[0].props.rowSelection.columnTitle.props.onChange({
    target: { checked: true },
  });
  r.render();
  assert.deepEqual(
    Array.from(r.nodes('Table')[0].props.rowSelection.selectedRowKeys),
    ['b', 'a'],
  );
  r.nodes('Table')[0].props.rowSelection.columnTitle.props.onChange({
    target: { checked: false },
  });
  r.render();
  assert.deepEqual(
    Array.from(r.nodes('Table')[0].props.rowSelection.selectedRowKeys),
    ['b'],
  );
  r.dispose();
});

for (const taskType of [
  'IMAGE_CLASSIFICATION',
  'TIME_SERIES',
  'STRUCTURED',
  'SEMI_STRUCTURED',
]) {
  test(`${taskType} rework uses shared three steps and keeps frozen references`, async () => {
    const scope = {
      ids: ['a', 'b'],
      specVersionId: 'v',
      referenceKind: 'RESULT_CANDIDATE',
      references: { a: 'result-a', b: 'result-b' },
    };
    const { r, calls, selections, button } = createFlow({
      taskType,
      rework: scope,
    });
    r.render();
    r.render();
    assert.equal(r.nodes('Steps')[0].props.items.length, 3);
    assert.equal(r.nodes('Table')[0].props.dataSource.length, 2);
    assert.equal(r.nodes('Select')[0].props.disabled, true);
    r.nodes('Checkbox')[1].props.onChange({ target: { checked: true } });
    r.render();
    await flushHooks();
    r.render();
    button('下一步：配置任务').props.onClick();
    r.render();
    const models = r.nodes('Table')[0];
    assert.equal(
      models.props.rowSelection.getCheckboxProps(
        models.props.dataSource.find((row) => row.agentId === 'no'),
      ).disabled,
      true,
    );
    models.props.rowSelection.onChange(['yes']);
    r.render();
    button('下一步：确认发布').props.onClick();
    await flushHooks();
    r.render();
    assert.equal(selections[0].intent, 'REWORK');
    assert.equal(selections[0].items[0].reference.id, 'result-a');
    r.nodes('Steps')[0].props.onChange(1);
    r.render();
    button('下一步：确认发布').props.onClick();
    await flushHooks();
    r.render();
    assert.equal(selections.length, 2);
    button('确认发布').props.onClick();
    await flushHooks();
    r.render();
    assert.ok(calls[0].path.endsWith('/publication-groups'));
    assert.equal(calls[0].body.intent, 'REWORK');
    assert.equal(calls[0].body.human, true);
    assert.deepEqual(Array.from(calls[0].body.agentIds), ['yes']);
    r.dispose();
  });
}
