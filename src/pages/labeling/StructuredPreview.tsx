import type { SpecVersion } from '@/services/labeling';
import type { LiveResult } from '@/services/labelingOwner';
import FrozenResultEditor, { type FrozenEditorSpec } from './FrozenResultEditor';

export default function StructuredPreview({ projectId, row, spec, onSave, busy = false, assignmentId }: {
  assignmentId?: string; projectId: string;
  row: Pick<LiveResult, 'sampleId' | 'resultId' | 'reviewRevision' | 'result'>;
  spec: SpecVersion & FrozenEditorSpec; busy?: boolean; onSave?: (result: any) => Promise<void>;
}) {
  const path = assignmentId ? `/assignments/${assignmentId}/samples/${row.sampleId}/data`
    : `/projects/${projectId}/samples/${row.sampleId}/data`;
  return <FrozenResultEditor key={`${row.sampleId}:${row.resultId}:${row.reviewRevision}`} spec={spec}
    path={path} result={row.result ?? undefined} readOnly={!onSave || busy}
    onSave={onSave ? async value => onSave(value) : undefined} />;
}
