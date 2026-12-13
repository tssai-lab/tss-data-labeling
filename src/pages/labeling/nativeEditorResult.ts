export function nativeEditorResult(value: any): any {
  if (value && typeof value === 'object' && typeof value.schemaVersion === 'string') return value;
  if (value?.result && typeof value.result.schemaVersion === 'string') return value.result;
  return undefined;
}
