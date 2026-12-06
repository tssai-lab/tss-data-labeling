import RecordDataEditor from './RecordDataEditor';
import StructuredRangeEditor from './StructuredRangeEditor';
export const recordEditors = Object.freeze({
  'structured-entity-extraction-editor': RecordDataEditor,
  'semi-structured-relation-annotation-editor': RecordDataEditor,
  'structured-range-annotation-editor': StructuredRangeEditor,
});
export function recordEditor(key?: string) {
  return key && Object.hasOwn(recordEditors, key)
    ? recordEditors[key as keyof typeof recordEditors]
    : undefined;
}
