import { nativeEditorResult } from './nativeEditorResult';
import { Alert, Button, Spin } from 'antd';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  describeLabelingError,
  labelingBlob,
  labelingJson,
  sampleBlob,
} from '@/services/labeling';
import {
  categoryOf,
  type NativeProject,
  type NativeSpec,
} from '@/services/nativeLabeling';
import { isLegacyProjectSpec } from '@/services/projectCompatibility.mjs';
import ClassificationImageEditor from './ClassificationImageEditor';
import MultilabelImageEditor from './MultilabelImageEditor';
import RecordDataEditor from './RecordDataEditor';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';

export default function ProjectSampleEditor({
  project,
  version,
  sampleId,
  result,
  onSave,
  onGuard,
  tableFooter,
  compact = false,
  confirmRevision = false,
}: {
  project: NativeProject;
  version: NativeSpec;
  sampleId: string;
  compact?: boolean;
  confirmRevision?: boolean;
  tableFooter?: ReactNode;
  result?: any;
  onSave?: (result: any) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
}) {
  const legacy = isLegacyProjectSpec(version, project.taskType);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [selectedLabel, setSelectedLabel] = useState(result?.labelId || '');
  const [selectedLabels, setSelectedLabels] = useState<string[]>(result?.labelIds || []);
  const [reviewSaving, setReviewSaving] = useState(false);
  const state = useRef({ dirty: false, saving: false });
  const initialLabel = result?.labelId || '';
  const initialLabels = JSON.stringify(result?.labelIds || []);
  useEffect(() => {
    setSelectedLabel(initialLabel);
    setSelectedLabels(JSON.parse(initialLabels));
    setSaveError('');
    state.current = { dirty: false, saving: false };
  }, [sampleId, version.specVersionId, initialLabel, initialLabels]);
  useEffect(() => {
    setImage('');
    setError('');
    if (!legacy) return;
    const controller = new AbortController();
    let url = '';
    void (async () => {
      if (['IMAGE_CLASSIFICATION', 'IMAGE_MULTILABEL'].includes(project.taskType)) {
        let inputError: unknown;
        let imageResource: { url: string; mediaType: string } | undefined;
        try {
          const input = await labelingJson<{
            resources?: { url: string; mediaType: string }[];
          }>(`/projects/${project.projectId}/samples/${sampleId}/native-input`, {
            signal: controller.signal,
          });
          imageResource = input.resources?.find((resource) =>
            resource.mediaType.startsWith('image/'),
          );
        } catch (reason) {
          if (controller.signal.aborted) return;
          inputError = reason;
        }
        try {
          const blob = imageResource
            ? await labelingBlob(
                imageResource.url.replace('/api/labeling/v1', ''),
                controller.signal,
              )
            : await sampleBlob(project.projectId, sampleId, controller.signal);
          if (controller.signal.aborted) return;
          url = URL.createObjectURL(blob);
          setImage(url);
        } catch (fileError) {
          if (controller.signal.aborted) return;
          if (inputError) {
            throw new Error(
              `图片预览失败。原生样本接口：${describeLabelingError(inputError)}；图片文件接口：${describeLabelingError(fileError)}`,
            );
          }
          throw fileError;
        }
      }
    })().catch((reason) => {
      if (!controller.signal.aborted) setError(describeLabelingError(reason));
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [legacy, project.projectId, project.taskType, sampleId]);
  useEffect(() => {
    if (!legacy) return;
    onGuard?.(
      () =>
        !state.current.saving &&
        (!state.current.dirty ||
          window.confirm('当前修订尚未保存，是否放弃并离开？')),
    );
    const warn = (event: BeforeUnloadEvent): void => {
      if (state.current.dirty || state.current.saving) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
      onGuard?.(() => true);
    };
  }, [legacy, project.taskType, sampleId]);
  if (version.schemaVersion === 'label-studio-v1') {
    return (
      <Alert
        showIcon
        type="warning"
        message="历史规范已停用"
        description="该结果绑定已停用的 Label Studio XML 规范，不能在此查看或修订。历史结果仍保留在系统中。"
      />
    );
  }
  if (project.taskType === 'TIMESERIES_ANNOTATION') {
    return (
      <Alert
        showIcon
        type="warning"
        message="旧时序任务已停用"
        description="该历史任务绑定的是旧输入和结果格式，当前平台不再提供查看或修订编辑器。"
      />
    );
  }
  const templateId = version.templateId || '';
  if (!legacy && templateId === 'energy-time-series')
    return (
      <TimeSeriesWindowEditor
        path={`/projects/${project.projectId}/samples/${sampleId}/data`}
        result={nativeEditorResult(result)}
        allowEmpty={!!version.editorConfig?.completion?.allowEmpty}
        resultSchemaVersion={version.templateVersion || '1.0.0'}
        energyRules={version.editorConfig?.energyRules}
        labels={version.labels}
        readOnly={!onSave}
        instructions={version.instructions}
        instructionsDisplay={compact ? 'collapsed' : 'plain'}
        onGuard={onGuard}
        confirmRevision={confirmRevision}
        onSave={onSave ? async (value) => onSave(value) : undefined}
      />
    );
  if (!legacy && ['structured-entity-extraction', 'semi-structured-relation-annotation'].includes(templateId)) {
    const structured = templateId === 'structured-entity-extraction';
    return <RecordDataEditor
      compact={compact}
      tableFooter={tableFooter}
      path={`/projects/${project.projectId}/samples/${sampleId}/data`}
      mode={structured ? 'entity' : 'relation'}
      result={nativeEditorResult(result)}
      resultSchemaId={version.resultSchemaId || ''}
      entityLabels={version.editorConfig.entityLabels || []}
      relationLabels={structured ? [] : version.labels}
      instructions={version.instructions}
      readOnly={!onSave}
      allowEmpty={version.editorConfig.completion?.allowEmpty}
      onGuard={onGuard}
      confirmRevision={confirmRevision}
      onSave={onSave ? async (value) => onSave(value) : undefined}
    />;
  }
  if (!legacy)
    return <Alert showIcon type="warning" message="当前插件没有注册结果编辑器" />;
  if (error) return <Alert type="error" message={error} />;
  if (project.taskType === 'IMAGE_CLASSIFICATION' && initialLabel &&
      !version.labels.some((label) => label.id === initialLabel))
    return <Alert type="error" message="当前分类不属于冻结规范，请核对历史结果" />;
  if (project.taskType === 'IMAGE_MULTILABEL' &&
      (!Array.isArray(result?.labelIds || []) ||
        (result?.labelIds || []).some((id: string) => !version.labels.some((label) => label.id === id))))
    return <Alert type="error" message="当前分类不属于冻结规范，请核对历史结果" />;
  if (project.taskType === 'IMAGE_CLASSIFICATION')
    return image ? (
      <div>
        {saveError && <Alert type="error" showIcon message={saveError} />}
        <ClassificationImageEditor
          imageUrl={image}
          labels={version.labels}
          value={selectedLabel}
          onChange={onSave ? (labelId) => {
            setSelectedLabel(labelId);
            state.current.dirty = labelId !== initialLabel;
          } : undefined}
          disabled={reviewSaving}
        />
        {onSave && (
          <Button
            type="primary"
            style={{ marginTop: 12 }}
            loading={reviewSaving}
            disabled={(!selectedLabel && !version.editorConfig?.completion?.allowEmpty) || !state.current.dirty}
            onClick={() => {
              state.current.saving = true;
              setSaveError('');
              setReviewSaving(true);
              void onSave(selectedLabel ? { labelId: selectedLabel } : {})
                .then(() => { state.current.dirty = false; })
                .catch((reason: unknown) => { setSaveError(describeLabelingError(reason)); })
                .finally(() => { state.current.saving = false; setReviewSaving(false); });
            }}
          >{confirmRevision ? '修改并确认' : '保存修订结果'}</Button>
        )}
      </div>
    ) : (
      <Spin />
    );
  if (project.taskType === 'IMAGE_MULTILABEL')
    return image ? (
      <div>
        {saveError && <Alert type="error" showIcon message={saveError} />}
        <MultilabelImageEditor imageUrl={image} labels={version.labels} value={selectedLabels}
          onChange={onSave ? (ids) => {
            setSelectedLabels(ids);
            state.current.dirty = JSON.stringify([...ids].sort()) !== JSON.stringify([...JSON.parse(initialLabels)].sort());
          } : undefined}
          disabled={reviewSaving} />
        {onSave && <Button type="primary" style={{ marginTop: 12 }} loading={reviewSaving}
          disabled={(!selectedLabels.length && !version.editorConfig?.completion?.allowEmpty) || !state.current.dirty}
          onClick={() => {
            state.current.saving = true;
            setSaveError('');
            setReviewSaving(true);
            void onSave(selectedLabels.length ? { labelIds: [...selectedLabels].sort() } : {})
              .then(() => { state.current.dirty = false; })
              .catch((reason: unknown) => { setSaveError(describeLabelingError(reason)); })
              .finally(() => { state.current.saving = false; setReviewSaving(false); });
          }}>{confirmRevision ? '修改并确认' : '保存修订结果'}</Button>}
      </div>
    ) : <Spin />;
  return <Alert showIcon type="warning" message="该历史项目没有可用的原生结果编辑器" />;
}
