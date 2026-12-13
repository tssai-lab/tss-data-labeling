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

test('半结构化使用统一字段编辑区，保留字段/实体关系端点，删除实体级联清除关联关系', async () => {
  const { r, saves } = await setup({ mode: 'relation' }, { record: { name: '李四', org: '远山设备有限公司' } });
  try {
    assert.equal(r.nodes('table').length, 1);
    assert.equal(r.nodes('TextArea').filter((node) => node.props['aria-label']?.startsWith('字段内容 ')).length, 1);
    field(r, '/name').props.onClick(); r.render();
    selectText(r, '李四', 'person');
    const select = (label, value) => { r.nodes('Select').find((node) => node.props['aria-label'] === label).props.onChange(value); r.render(); };
    select('关系起点', 'entity:entity-1'); select('关系终点', 'field:/org');
    button(r, '添加关系').props.onClick(); r.render();
    button(r, '标记完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.deepEqual(plain(saves[0].result.relations), [{ from: 'entity-1', to: '/org', labelId: 'works' }]);
    r.nodes('Button').find((node) => node.props['aria-label'] === '删除实体 李四').props.onClick(); r.render();
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[1].result.entities.length, 0);
    assert.equal(saves[1].result.relations.length, 0);
  } finally { r.dispose(); }
});

const documentSource = { sourcePath: 'records.json', sourceRow: 2, record: {
  person: { name: '李四' }, organization: { name: '远山设备有限公司', city: '苏州' },
  description: '任职记录😀：李四目前在远山设备有限公司任工程师。',
  amount: -12.5, zero: 0, review_needed: false, note: null,
  empty: {}, list: [], related: [{ name: '另一位李四' }], 'a/b~c': '特殊字段',
} };
const relationSelect = (r, label, value) => {
  r.nodes('Select').find((node) => node.props['aria-label'] === label).props.onChange(value); r.render();
};

test('半结构化显示嵌套字段路径与原始类型，默认描述且只有一套实体工具栏', async () => {
  const { r } = await setup({ mode: 'relation' }, documentSource);
  try {
    assert.equal(editor(r).props['aria-label'], '字段内容 /description');
    assert.equal(r.nodes('Select').filter((node) => node.props['aria-label'] === '实体类型').length, 1);
    assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '实体类型').props.value, undefined);
    for (const path of ['/person/name', '/organization/name', '/organization/city', '/related/0/name', '/a~1b~0c']) {
      assert.ok(field(r, path));
    }
    for (const [path, expected] of [['/amount', '-12.5'], ['/zero', '0'], ['/review_needed', 'false'], ['/note', 'null'], ['/empty', '{}'], ['/list', '[]']]) {
      field(r, path).props.onClick(); r.render();
      assert.equal(textOf(r.nodes('pre')[0]), expected);
      assert.equal(editor(r), undefined);
    }
    field(r, '/description').props.onClick(); r.render();
    assert.equal(editor(r).props.value, documentSource.record.description);
  } finally { r.dispose(); }
});

test('半结构化跨字段添加实体和实体关系，保存与重新载入保留备注和 UTF-16 位置', async () => {
  const { r, saves, guard } = await setup({ mode: 'relation' }, documentSource);
  try {
    const span = selectText(r, '李四', 'person');
    field(r, '/organization/name').props.onClick(); r.render();
    selectText(r, '远山设备有限公司', 'org');
    relationSelect(r, '关系起点', 'entity:entity-1');
    relationSelect(r, '关系终点', 'entity:entity-2');
    const choices = r.nodes('Select').find((node) => node.props['aria-label'] === '关系终点').props.options;
    assert.ok(choices.some((option) => option.value === 'entity:entity-2' && option.label.includes('/organization/name')));
    button(r, '添加关系').props.onClick(); r.render();
    r.nodes('TextArea').find((node) => node.props['aria-label'] === '标注备注').props.onChange({ target: { value: '半结构化验收' } }); r.render();
    assert.equal(guard(), false);
    button(r, '保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.equal(guard(), true);
    assert.equal(saves[0].done, false);
    assert.deepEqual(plain(saves[0].result.entities[0]), { id: 'entity-1', path: '/description', ...span, labelId: 'person' });
    assert.deepEqual(plain(saves[0].result.relations), [{ from: 'entity-1', to: 'entity-2', labelId: 'works' }]);
    r.props.result = plain(saves[0].result); r.props.readOnly = true; r.render(); r.render();
    assert.ok(r.nodes('td').some((node) => textOf(node) === '李四'));
    assert.ok(r.nodes('td').some((node) => textOf(node) === '远山设备有限公司'));
    assert.ok(r.nodes('section').some((node) => node.props['aria-label'] === '标注备注' && textOf(node).includes('半结构化验收')));
    assert.equal(r.nodes('Select').length, 0);
    assert.equal(r.nodes('Button').length, 0);
  } finally { r.dispose(); }
});

test('半结构化只选字段也可完成关系标注，删除关系保留实体且关闭空结果时不能完成', async () => {
  const { r, saves } = await setup({ mode: 'relation' }, documentSource);
  try {
    assert.equal(button(r, '标记完成并保存').props.disabled, true);
    relationSelect(r, '关系起点', 'field:/person/name');
    relationSelect(r, '关系终点', 'field:/organization/name');
    button(r, '添加关系').props.onClick(); r.render();
    assert.equal(button(r, '标记完成并保存').props.disabled, false);
    button(r, '标记完成并保存').props.onClick(); await flushHooks(); r.render();
    assert.equal(saves[0].done, true);
    assert.equal(saves[0].result.entities.length, 0);
    assert.deepEqual(plain(saves[0].result.relations), [{ from: '/person/name', to: '/organization/name', labelId: 'works' }]);
    selectText(r, '李四', 'person');
    r.nodes('Button').find((node) => node.props['aria-label'] === '删除关系 1').props.onClick(); r.render();
    assert.equal(button(r, '标记完成并保存').props.disabled, true);
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[1].result.entities.length, 1);
    assert.equal(saves[1].result.relations.length, 0);
    r.props.allowEmpty = true; r.render();
    assert.equal(button(r, '标记完成并保存').props.disabled, false);
  } finally { r.dispose(); }
});

test('半结构化删除实体后清除关联关系和待选端点，阻止失效端点或自连接', async () => {
  const { r, saves } = await setup({ mode: 'relation' }, documentSource);
  try {
    selectText(r, '李四', 'person');
    relationSelect(r, '关系起点', 'entity:entity-1');
    relationSelect(r, '关系终点', 'field:/organization/name');
    button(r, '添加关系').props.onClick(); r.render();
    relationSelect(r, '关系起点', 'entity:entity-1');
    relationSelect(r, '关系终点', 'field:/organization/name');
    r.nodes('Button').find((node) => node.props['aria-label'] === '删除实体 李四').props.onClick(); r.render();
    assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '关系起点').props.value, undefined);
    relationSelect(r, '关系起点', 'entity:entity-1');
    button(r, '添加关系').props.onClick(); r.render();
    assert.ok(r.nodes('Alert').some((node) => node.props.type === 'warning' && node.props.message === '所选关系起点已失效，请重新选择'));
    relationSelect(r, '关系起点', 'field:/organization/name');
    button(r, '添加关系').props.onClick(); r.render();
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[0].result.relations.length, 0);
  } finally { r.dispose(); }
});

test('关系添加失败在操作区显示具体警告并标出缺失或相同的端点，修正后可添加且清除警告', async () => {
  const { r, saves, guard } = await setup({ mode: 'relation' }, documentSource);
  try {
    const select = (name) => r.nodes('Select').find((node) => node.props['aria-label'] === name);
    const warning = () => r.nodes('Alert').find((node) => node.props.type === 'warning');
    assert.equal(warning(), undefined);
    button(r, '添加关系').props.onClick(); r.render();
    assert.equal(warning().props.message, '请先选择关系起点和终点');
    assert.equal(warning().props.role, 'alert');
    for (const name of ['关系起点', '关系终点']) {
      assert.equal(select(name).props.status, 'warning');
      assert.equal(select(name).props['aria-invalid'], true);
      assert.equal(select(name).props['aria-describedby'], warning().props.id);
    }
    assert.equal(guard(), true);
    relationSelect(r, '关系起点', 'field:/person/name');
    assert.equal(warning().props.message, '请先选择关系终点');
    assert.equal(select('关系起点').props.status, undefined);
    relationSelect(r, '关系终点', 'field:/person/name');
    button(r, '添加关系').props.onClick(); r.render();
    assert.equal(warning().props.message, '关系起点和终点不能相同，请重新选择');
    assert.equal(select('关系起点').props.status, 'warning');
    assert.equal(select('关系终点').props.status, 'warning');
    button(r, '保存草稿').props.onClick(); await flushHooks(); r.render();
    assert.equal(saves[0].result.relations.length, 0);
    relationSelect(r, '关系终点', 'field:/organization/name');
    assert.equal(warning(), undefined);
    button(r, '添加关系').props.onClick(); r.render();
    assert.equal(warning(), undefined);
    assert.equal(select('关系起点').props.status, undefined);
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[1].result.relations.length, 1);
  } finally { r.dispose(); }
});

test('只选终点或关系类型无效时有对应警告，切换样本后清除警告', async () => {
  const { r, saves } = await setup({ mode: 'relation' }, documentSource);
  try {
    const warning = () => r.nodes('Alert').find((node) => node.props.type === 'warning');
    relationSelect(r, '关系终点', 'field:/organization/name');
    button(r, '添加关系').props.onClick(); r.render();
    assert.equal(warning().props.message, '请先选择关系起点');
    relationSelect(r, '关系类型', '');
    relationSelect(r, '关系起点', 'field:/person/name');
    button(r, '添加关系').props.onClick(); r.render();
    assert.equal(warning().props.message, '请先选择有效的关系类型');
    assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === '关系类型').props.status, 'warning');
    button(r, '保存草稿').props.onClick(); await flushHooks();
    assert.equal(saves[0].result.relations.length, 0);
    r.props.path = '/input/next-document'; r.props.result = { entities: [], relations: [] };
    r.render(); await flushHooks(); r.render(); r.render();
    assert.equal(warning(), undefined);
    for (const name of ['关系起点', '关系类型', '关系终点']) {
      assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === name).props.status, undefined);
    }
  } finally { r.dispose(); }
});

test('半结构化点击实体字段可定位原文，切换样本后清除待选关系和文字选区', async () => {
  const { r } = await setup({ mode: 'relation' }, documentSource);
  try {
    const span = selectText(r, '李四', 'person');
    const locations = [];
    r.nodes('section').find((node) => node.props['aria-label'] === '当前字段标注').props.ref.current = {
      scrollIntoView: () => locations.push('scrolled'),
      querySelector: () => ({ focus: () => {}, setSelectionRange: (start, end) => locations.push([start, end]) }),
    };
    field(r, '/person/name').props.onClick(); r.render();
    r.nodes('button').find((node) => node.props['aria-label'] === '定位实体 李四，字段 /description').props.onClick(); r.render();
    assert.equal(editor(r).props.value, documentSource.record.description);
    assert.deepEqual(locations, ['scrolled', [span.start, span.end]]);
    relationSelect(r, '关系起点', 'entity:entity-1');
    relationSelect(r, '关系终点', 'field:/organization/name');
    r.props.path = '/input/next-document'; r.props.result = { entities: [], relations: [] };
    r.render(); await flushHooks(); r.render(); r.render();
    for (const label of ['关系起点', '关系终点', '实体类型']) {
      assert.equal(r.nodes('Select').find((node) => node.props['aria-label'] === label).props.value, undefined);
    }
    assert.equal(button(r, '标记所选实体').props.disabled, true);
    assert.equal(locations.length, 2);
  } finally { r.dispose(); }
});
