import { resolveTaskTemplate, type TaskBinding } from './labelingTemplates.mjs';
import type { Label } from './annotationResult';

export type SpecificationDraft = {
  labels: readonly Label[];
  entityLabels?: readonly Label[];
  instructions: string;
  completion?: { allowEmpty?: boolean };
};
export function copySpecificationDraft(draft: SpecificationDraft): {
  labels: Label[]; entityLabels?: Label[]; instructions: string; completion: { allowEmpty: boolean };
} {
  return { labels: draft.labels.map(label => ({ ...label })),
    entityLabels: draft.entityLabels?.map(label => ({ ...label })),
    instructions: draft.instructions, completion: { allowEmpty: !!draft.completion?.allowEmpty } };
}
const normalizedLabels = (labels: readonly Label[] = []) => labels.map(({ id, name }) => ({ id, name: name.trim() }));
export function sameSpecificationDraft(a: SpecificationDraft, b: SpecificationDraft) {
  const canonical = (value: SpecificationDraft) => ({ labels: normalizedLabels(value.labels),
    entityLabels: normalizedLabels(value.entityLabels), instructions: value.instructions,
    allowEmpty: !!value.completion?.allowEmpty });
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}
export function validSpecificationLabels(labels: readonly Label[]) {
  return labels.length > 0 && labels.every(label => !!label.id && !!label.name.trim())
    && new Set(labels.map(label => label.id)).size === labels.length
    && new Set(labels.map(label => label.name.trim())).size === labels.length;
}
export function matchesTemplateBinding(template: TaskBinding, binding: TaskBinding) {
  return template.taskType === binding.taskType && template.templateId === binding.templateId
    && template.templateVersion === binding.templateVersion;
}
export function specificationFromDraft(binding: TaskBinding, draft: SpecificationDraft, editorConfig: Record<string, unknown> = {}) {
  const plugin = resolveTaskTemplate(binding);
  const entity = plugin.editorKey === 'structured-entity-extraction-editor';
  const relation = plugin.editorKey === 'semi-structured-relation-annotation-editor';
  return { taskType: plugin.taskType, templateId: plugin.id, templateVersion: plugin.version,
    schemaVersion: plugin.resultFormat, labels: normalizedLabels(draft.labels), instructions: draft.instructions,
    editorConfig: { ...editorConfig, configVersion: 1,
      ...(entity || relation ? { entityLabels: normalizedLabels(entity ? draft.labels : draft.entityLabels) } : {}),
      completion: { allowEmpty: !!draft.completion?.allowEmpty } } };
}
