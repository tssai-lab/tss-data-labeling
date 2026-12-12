import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTypeScriptModule } from '../../../scripts/qa/load-typescript-module.mjs';

test('填写或删除最后一个空标签后才可继续添加，空白字符不视为有效名称', () => {
  const react = { createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.flat(Infinity) } }) };
  const { LabelDefinitionEditor } = loadTypeScriptModule(new URL('./LabelDefinitionEditor.tsx', import.meta.url), {
    react, antd: { Button: 'Button', Input: 'Input', Typography: { Title: 'Title', Text: 'Text' } },
    '@/services/annotationId.mjs': { annotationId: () => 'new-label' },
    './workspaceUi.less': { default: {} },
  }, { React: react });
  let labels = [];
  let disabled = false;
  const render = () => {
    const tree = LabelDefinitionEditor({ labels, disabled, onChange: (next) => { labels = next; } });
    const nodes = [];
    const visit = (node) => {
      if (!node || typeof node !== 'object') return;
      nodes.push(node);
      node.props.children.forEach(visit);
    };
    visit(tree);
    return {
      add: nodes.find((node) => node.type === 'Button' && node.props.children.includes('添加标签')),
      lastInput: nodes.filter((node) => node.type === 'Input').at(-1),
      inputs: nodes.filter((node) => node.type === 'Input'),
      alert: nodes.find((node) => node.props.role === 'alert'),
      lastDelete: nodes.filter((node) => node.type === 'Button' && node.props.children.includes('删除')).at(-1),
    };
  };
  assert.equal(render().add.props.disabled, false);
  render().add.props.onClick();
  assert.equal(labels.length, 1);
  assert.equal(render().add.props.disabled, true);
  render().lastInput.props.onChange({ target: { value: '   ' } });
  assert.equal(render().add.props.disabled, true);
  render().lastInput.props.onChange({ target: { value: '人物' } });
  assert.equal(render().add.props.disabled, false);
  render().add.props.onClick();
  assert.equal(labels.length, 2);
  assert.equal(render().add.props.disabled, true);
  render().lastDelete.props.onClick();
  assert.equal(render().add.props.disabled, false);
  labels = [{ id: 'person', name: '人物' }, { id: 'second', name: ' 人物 ' }];
  assert.equal(render().add.props.disabled, true);
  assert.ok(render().alert);
  assert.ok(render().inputs.every((input) => input.props.status === 'error'));
  render().lastInput.props.onChange({ target: { value: '组织' } });
  assert.equal(render().add.props.disabled, false);
  assert.equal(render().alert, undefined);
  assert.ok(render().inputs.every((input) => input.props.status === undefined));
  disabled = true;
  assert.equal(render().add.props.disabled, true);
});
