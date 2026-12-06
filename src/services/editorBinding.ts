import { resolveTaskTemplate, type TaskBinding } from './labelingTemplates.mjs';

// Resolve the frozen plugin version once for all editor hosts. Never infer from
// the current project type: an older specification can use a different plugin.
export function editorBinding(spec: TaskBinding) {
  try {
    return { binding: resolveTaskTemplate(spec), error: '' };
  } catch (reason) {
    return {
      binding: undefined,
      error: reason instanceof Error ? reason.message : '无法解析结果编辑器',
    };
  }
}
