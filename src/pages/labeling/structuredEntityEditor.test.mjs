import assert from 'node:assert/strict';
import test from 'node:test';
import { flushHooks, renderHooks } from '../../../scripts/qa/render-hook-component.mjs';

const source = {
  displayName: 'records.csv#row-3', sourceRow: 3,
  columns: ['record_id', 'name', 'organization', 'city', 'amount', 'description'],
  record: { city: '苏州', name: '李四', amount: '-12.5', record_id: '00002',
    description: '任职记录😀：李四目前在远山设备有限公司任工程师。', organization: '远山设备有限公司' },
};
const labels = [{ id: 'person', name: '人员' }, { id: 'org', name: '组织' }];
const plain = (value) => JSON.parse(JSON.stringify(value));
const textOf = (node) => typeof node === 'string' || typeof node === 'number' ? String(node)
  : (node?.props?.children || []).map(textOf).join('');
const button = (r, text) => r.nodes('Button').find((node) => textOf(node) === text);
const field = (r, name) => r.nodes('button').find((node) => node.props['aria-label'] === `查看字段 ${name}`);
const editor = (r) => r.nodes('TextArea').find((node) => node.props['aria-label']?.startsWith('字段内容 '));

async function setup(props = {}, data = source) {
  const saves = [];
  let id = 0;
  let guard;
  let confirms = 0;
  const r = renderHooks(new URL('./RecordDataEditor.tsx', import.meta.url), {
    path: '/input/current', mode: 'entity', resultSchemaId: 'structured-entity-result-v1',
    entityLabels: labels, relationLabels: [{ id: 'works', name: '任职于' }],
    onSave: async (result, done) => { saves.push({ result, done }); }, onGuard: (next) => { guard = next; },
    ...props,
  }, {
    antd: { Alert: 'Alert', Button: 'Button', Card: 'Card', Input: { TextArea: 'TextArea' },
      Select: 'Select', Space: 'Space', Spin: 'Spin', Tag: 'Tag', Typography: { Text: 'Text', Paragraph: 'Paragraph' } },
    '@/services/annotationId.mjs': { annotationId: () => `entity-${++id}` },
    '@/services/labeling': { labelingJson: async () => data, describeLabelingError: (error) => error.message },
    './useSaveNotification': { useSaveNotification: () => ({ saved() {} }) },
    './workspaceUi.less': { default: {} },
  }, { window: { confirm: () => { confirms++; return false; } } });
  r.render(); await flushHooks(); r.render(); r.render();
  return { r, saves, guard: () => guard(), confirms: () => confirms };
}

function selectText(r, text, type) {
  const area = editor(r);
  const start = area.props.value.indexOf(text);
  assert.ok(start >= 0);
  const target = { selectionStart: start, selectionEnd: start + text.length };
  area.props.ref({ resizableTextArea: { textArea: target } });
  area.props.onSelect({ currentTarget: target }); r.render();
  r.nodes('Select').find((node) => node.props['aria-label'] === '实体类型').props.onChange(type); r.render();
  assert.equal(button(r, '标记所选实体').props.disabled, false);
  button(r, '标记所选实体').props.onClick(); r.render();
  return { start, end: start + text.length };
}

test('按 CSV 原列序显示一条记录，默认展开描述，切换字段保留原始值', async () => {
  const { r } = await setup();
  try {
    assert.deepEqual(r.nodes('th').map(textOf), source.columns);
    assert.equal(editor(r).props['aria-label'], '字段内容 /description');
    assert.equal(r.nodes('Select').length, 1);
    assert.equal(r.nodes('Select')[0].props.value, undefined);
    assert.equal(button(r, '标记所选实体').props.disabled, true);
    field(r, 'record_id').props.onClick(); r.render();
    assert.equal(editor(r).props.value, '00002');
    assert.equal(field(r, 'record_id').props['aria-pressed'], true);
    field(r, 'amount').props.onClick(); r.render();
    assert.equal(editor(r).props.value, '-12.5');
    assert.equal(editor(r).props.readOnly, true);
  } finally { r.dispose(); }
});

test('跨字段标记实体，保存 UTF-16 选区；草稿不完成、取消离开保留修改、删除仅影响目标', async () => {
  const { r, saves, guard, confirms } = await setup();
  try {
    const position = selectText(r, '李四', 'person');
    assert.equal(guard(), false);
    assert.equal(confirms(), 1);
    button(r, '保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.equal(saves[0].done, false);
    assert.deepEqual(plain(saves[0].result.entities[0]), { id: 'entity-1', path: '/description', labelId: 'person', ...position });
    assert.equal(source.record.description.slice(position.start, position.end), '李四');
    assert.equal(guard(), true);
    field(r, 'organization').props.onClick(); r.render();
    selectText(r, '远山设备有限公司', 'org');
    assert.equal(r.nodes('table').length, 2);
    assert.equal(r.nodes('Button').filter((node) => node.props['aria-label']?.startsWith('删除实体 ')).length, 2);
    button(r, '标记完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.equal(saves[1].done, true);
    assert.equal(saves[1].result.entities.length, 2);
    r.nodes('Button').find((node) => node.props['aria-label'] === '删除实体 李四').props.onClick(); r.render();
    button(r, '保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.deepEqual(plain(saves[2].result.entities.map((entity) => entity.path)), ['/organization']);
  } finally { r.dispose(); }
});

test('重新载入历史实体可见且只读，无标注或删除、保存按钮', async () => {
  const start = source.record.description.indexOf('李四');
  const { r } = await setup({ readOnly: true, result: { entities: [
    { id: 'old', path: '/description', start, end: start + 2, labelId: 'person' },
  ] } });
  try {
    assert.ok(r.nodes('td').some((node) => textOf(node) === '李四'));
    assert.ok(r.nodes('Tag').some((node) => textOf(node) === '人员'));
    assert.equal(r.nodes('Select').length, 0);
    assert.equal(r.nodes('Button').length, 0);
    field(r, 'name').props.onClick(); r.render();
    assert.equal(editor(r).props.value, '李四');
    assert.equal(r.nodes('table').length, 2);
  } finally { r.dispose(); }
});

for (const mode of ['entity', 'relation']) {
  test(`${mode} 保存的备注在核查、提交及历史共用的只读编辑器中显示，切换样本不残留`, async () => {
    const notes = '结构化人工验收\n已检查实体范围与类型。';
    const writable = await setup({ mode });
    let saved;
    try {
      writable.r.nodes('TextArea').find((node) => node.props['aria-label'] === '标注备注')
        .props.onChange({ target: { value: notes } }); writable.r.render();
      button(writable.r, '保存草稿').props.onClick(); await flushHooks();
      saved = writable.saves[0].result;
      assert.equal(saved.notes, notes);
    } finally { writable.r.dispose(); }
    const { r } = await setup({ mode, readOnly: true, result: saved });
    try {
      const noteSection = () => r.nodes('section').find((node) => node.props['aria-label'] === '标注备注');
      assert.ok(textOf(noteSection()).includes(notes));
      assert.equal(r.nodes('Paragraph')[0].props.style.whiteSpace, 'pre-wrap');
      assert.equal(r.nodes('TextArea').some((node) => node.props['aria-label'] === '标注备注'), false);
      assert.equal(button(r, '保存草稿'), undefined);
      r.props.result = { ...saved, notes: '另一条记录的说明' }; r.render(); r.render();
      assert.ok(textOf(noteSection()).includes('另一条记录的说明'));
      assert.equal(textOf(noteSection()).includes(notes), false);
      r.props.result = { ...saved, notes: '' }; r.render(); r.render();
      assert.ok(textOf(noteSection()).includes('未填写标注备注'));
      assert.equal(textOf(noteSection()).includes('另一条记录的说明'), false);
    } finally { r.dispose(); }
  });
}

for (const readOnly of [false, true]) {
  test(`${readOnly ? '只读' : '编辑'}实体字段链接切回原文、滚动并选中对应文字，重复点击仍可定位且不改标注`, async () => {
    const start = source.record.description.indexOf('李四');
    const result = { entities: [{ id: 'saved-person', path: '/description', start, end: start + 2, labelId: 'person' }] };
    const { r, saves, guard } = await setup({ readOnly, result });
    try {
      const scrolls = [], focuses = [], ranges = [];
      const detail = r.nodes('section').find((node) => node.props['aria-label'] === '当前字段标注');
      detail.props.ref.current = {
        scrollIntoView: (options) => { scrolls.push(plain(options)); },
        querySelector: (selector) => {
          assert.equal(selector, 'textarea');
          assert.equal(editor(r).props['aria-label'], '字段内容 /description');
          return { focus: (options) => { focuses.push(plain(options)); },
            setSelectionRange: (from, to) => { ranges.push([from, to]); } };
        },
      };
      field(r, 'city').props.onClick(); r.render();
      assert.equal(editor(r).props.value, '苏州');
      const locate = () => r.nodes('button').find((node) => node.props['aria-label'] === '定位实体 李四，字段 description');
      locate().props.onClick(); r.render();
      assert.equal(editor(r).props.value, source.record.description);
      assert.equal(field(r, 'description').props['aria-pressed'], true);
      assert.deepEqual(scrolls, [{ block: 'center', behavior: 'instant' }]);
      assert.deepEqual(focuses, [{ preventScroll: true }]);
      assert.deepEqual(ranges, [[start, start + 2]]);
      locate().props.onClick(); r.render();
      assert.equal(scrolls.length, 2);
      assert.deepEqual(ranges[1], [start, start + 2]);
      assert.equal(guard(), true);
      assert.equal(saves.length, 0);
      if (!readOnly) {
        button(r, '保存草稿').props.onClick(); await flushHooks();
        assert.deepEqual(plain(saves[0].result.entities), result.entities);
      }
      r.props.path = '/input/another'; r.props.result = { entities: [] };
      r.render(); await flushHooks(); r.render(); r.render();
      assert.equal(scrolls.length, 2);
    } finally { r.dispose(); }
  });
}

test('数字零、布尔值、空值仅供查看；特殊列名保留 JSON Pointer 编码', async () => {
  const { r, saves } = await setup({}, { columns: ['zero', 'flag', 'empty', 'a/b~c'],
    record: { zero: 0, flag: false, empty: null, 'a/b~c': '李四' } });
  try {
    for (const [name, text] of [['zero', '0'], ['flag', 'false'], ['empty', 'null']]) {
      field(r, name).props.onClick(); r.render();
      assert.equal(r.nodes('pre')[0].props.children[0], text);
      assert.equal(editor(r), undefined);
    }
    field(r, 'a/b~c').props.onClick(); r.render();
    selectText(r, '李四', 'person');
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[0].result.entities[0].path, '/a~1b~0c');
  } finally { r.dispose(); }
});

test('空结果遵循规范开关，切换样本清除临时选区和实体类型', async () => {
  const { r, saves } = await setup();
  try {
    assert.equal(button(r, '标记完成并保存').props.disabled, true);
    button(r, '标记完成并保存').props.onClick(); await flushHooks();
    assert.equal(saves.length, 0);
    r.props.allowEmpty = true; r.render();
    assert.equal(button(r, '标记完成并保存').props.disabled, false);
    button(r, '标记完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.equal(saves[0].done, true);
    assert.equal(saves[0].result.entities.length, 0);
    selectText(r, '李四', 'person');
    r.props.path = '/input/next'; r.props.result = { entities: [] };
    r.render(); await flushHooks(); r.render(); r.render();
    assert.equal(r.nodes('Select')[0].props.value, undefined);
    assert.equal(button(r, '标记所选实体').props.disabled, true);
    assert.equal(r.nodes('table').length, 1);
  } finally { r.dispose(); }
});

test('半结构化保留逐字段视图与字段/实体关系端点，删除实体级联清除关联关系', async () => {
  const { r, saves } = await setup({ mode: 'relation' }, { record: { name: '李四', org: '远山设备有限公司' } });
  try {
    assert.equal(r.nodes('table').length, 0);
    assert.equal(r.nodes('TextArea').filter((node) => node.props['aria-label']?.startsWith('字段内容 ')).length, 2);
    const area = editor(r);
    const target = { selectionStart: 0, selectionEnd: 2 };
    area.props.ref({ resizableTextArea: { textArea: target } });
    area.props.onSelect({ currentTarget: target }); r.render();
    r.nodes('Button').find((node) => textOf(node) === '标记所选实体' && !node.props.disabled).props.onClick(); r.render();
    const select = (label, value) => { r.nodes('Select').find((node) => node.props['aria-label'] === label).props.onChange(value); r.render(); };
    select('关系起点', 'entity:entity-1'); select('关系终点', 'field:/org');
    button(r, '添加关系').props.onClick(); r.render();
    button(r, '标记完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.deepEqual(plain(saves[0].result.relations), [{ from: 'entity-1', to: '/org', labelId: 'works' }]);
    r.nodes('Tag').find((node) => node.props.closable).props.onClose(); r.render();
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[1].result.entities.length, 0);
    assert.equal(saves[1].result.relations.length, 0);
  } finally { r.dispose(); }
});
