import { formatAiCandidateLabel, type ParsedLabelConfig } from './aiCandidateLabel.mjs';
import { editorBinding } from './editorBinding';
import type { TaskBinding } from './labelingTemplates.mjs';
import type { Label, NativeEditorResult } from './annotationResult';

type CandidateSpec = TaskBinding & {
  labels?: readonly Label[];
  editorConfig?: { entityLabels?: readonly Label[]; parsedConfig?: ParsedLabelConfig };
};
type LegacyRegion = { from_name?: string; value?: Record<string, unknown> };
type CandidateShape = {
  schemaVersion?: string;
  labelId?: string;
  labelIds?: string[];
  windows?: { labelId: string }[];
  entities?: { labelId: string }[];
  relations?: { labelId: string }[];
  marks?: { labelId: string }[];
  result?: LegacyRegion[];
};

// Keep transport data unknown until the frozen contract has been resolved.
export function aiCandidateResult(raw: unknown, spec?: CandidateSpec): {
  result?: NativeEditorResult; label: string; rationale?: string; contractError?: string;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { label: '未生成标注区域' };
  const value = raw as CandidateShape;
  const resolved = editorBinding(spec || {});
  const labels = resolved.binding?.editorKey === 'structured-entity-extraction-editor'
    ? spec?.editorConfig?.entityLabels || spec?.labels : spec?.labels;
  const rationale = Array.isArray(value.result) ? value.result.find(entry => entry.from_name === 'energy_rationale')?.value?.text : undefined;
  const summary = {
    label: formatAiCandidateLabel(value, spec?.editorConfig?.parsedConfig, labels),
    rationale: Array.isArray(rationale) ? rationale.filter(line => typeof line === 'string').join('\n') : undefined,
  };
  if (resolved.error || !resolved.binding) return { ...summary, contractError: resolved.error || '执行规范缺失' };
  const binding = resolved.binding;
  const matches = binding.editorKey === 'time-series-window-editor'
    ? value.schemaVersion === binding.version && Array.isArray(value.windows)
    : binding.editorKey === 'structured-range-annotation-editor'
      ? value.schemaVersion === binding.resultSchemaId && Array.isArray(value.marks)
      : ['structured-entity-extraction-editor', 'semi-structured-relation-annotation-editor'].includes(binding.editorKey)
        ? value.schemaVersion === binding.resultSchemaId && Array.isArray(value.entities) && Array.isArray(value.relations)
        : binding.editorKey === 'image-classification-editor'
          ? value.labelId === undefined || typeof value.labelId === 'string'
          : binding.editorKey === 'image-multilabel-editor' && (value.labelIds === undefined || Array.isArray(value.labelIds));
  return matches ? { ...summary, result: raw as NativeEditorResult }
    : { ...summary, contractError: '候选结果与本轮冻结规范不匹配，请核对执行结果契约' };
}
