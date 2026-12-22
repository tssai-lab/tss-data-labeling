import { Alert } from 'antd';
import type { EnergyRules } from './EnergyReferencePanel';
import type { SpecVersion } from '@/services/labeling';
import type { LiveResult } from '@/services/labelingOwner';
import RecordDataEditor from './RecordDataEditor';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';

export default function StructuredPreview({
  projectId,
  row,
  spec,
  onSave,
  busy = false,
  assignmentId,
}: {
  assignmentId?: string;
  projectId: string;
  row: Pick<LiveResult, 'sampleId' | 'resultId' | 'reviewRevision' | 'result'>;
  spec: SpecVersion & {
    editorConfig?: {
      entityLabels?: { id: string; name: string }[];
      completion?: { allowEmpty?: boolean };
      energyRules?: EnergyRules;
    };
  };
  busy?: boolean;
  onSave?: (result: any) => Promise<void>;
}) {
  const path = assignmentId
    ? `/assignments/${assignmentId}/samples/${row.sampleId}/data`
    : `/projects/${projectId}/samples/${row.sampleId}/data`;
  const result = row.result ?? undefined;
  const editorKey = spec.editorKey;

  if (editorKey === 'time-series-window-editor') {
    return (
      <TimeSeriesWindowEditor
        key={`${row.resultId}:${row.reviewRevision}`}
        path={path}
        result={result}
        resultSchemaVersion={spec.templateVersion || '1.0.0'}
        energyRules={spec.editorConfig?.energyRules}
        labels={spec.labels}
        readOnly={!onSave || busy}
        onSave={onSave ? async (value) => onSave(value) : undefined}
      />
    );
  }

  if (
    editorKey === 'structured-entity-extraction-editor' ||
    editorKey === 'semi-structured-relation-annotation-editor'
  ) {
    const entityMode = editorKey === 'structured-entity-extraction-editor';
    return (
      <RecordDataEditor
        key={`${row.resultId}:${row.reviewRevision}`}
        path={path}
        mode={entityMode ? 'entity' : 'relation'}
        result={result}
        resultSchemaId={spec.resultSchemaId || ''}
        entityLabels={spec.editorConfig?.entityLabels || []}
        relationLabels={entityMode ? [] : spec.labels}
        instructions={spec.instructions}
        readOnly={!onSave || busy}
        allowEmpty={spec.editorConfig?.completion?.allowEmpty}
        onSave={onSave ? async (value) => onSave(value) : undefined}
      />
    );
  }

  return (
    <Alert
      showIcon
      type="warning"
      message="没有可用的原生样本预览编辑器"
      description={`当前插件未注册预览组件：${editorKey || spec.templateId || '未知插件'}`}
    />
  );
}
