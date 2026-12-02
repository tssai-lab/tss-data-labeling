import { Alert, Button, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import {
  describeLabelingError,
  labelingBlob,
  labelingJson,
  sampleBlob,
} from '@/services/labeling';
import type { EnergyInput, EnergyResult } from '@/services/labelingEnergy.mjs';
import {
  categoryOf,
  type NativeProject,
  type NativeSpec,
} from '@/services/nativeLabeling';
import { isLegacyProjectSpec } from '@/services/projectCompatibility.mjs';
import ClassificationImageEditor from './ClassificationImageEditor';
import MultilabelImageEditor from './MultilabelImageEditor';
import NativeEditor from './NativeEditor';
import TimeSeriesWindowEditor from './TimeSeriesWindowEditor';
import { EnergyTaskEditor } from './TaskEditorHost';

export default function ProjectSampleEditor({
  project,
  version,
  sampleId,
  result,
  onSave,
  onGuard,
}: {
  project: NativeProject;
  version: NativeSpec;
  sampleId: string;
  result?: any;
  onSave?: (result: any) => Promise<void>;
  onGuard?: (guard: () => boolean) => void;
}) {
  const legacy = isLegacyProjectSpec(version, project.taskType);
  const [image, setImage] = useState('');
  const [energy, setEnergy] = useState<EnergyInput>();
  const [error, setError] = useState('');
  const [selectedLabel, setSelectedLabel] = useState(result?.labelId || '');
  const [selectedLabels, setSelectedLabels] = useState<string[]>(result?.labelIds || []);
  const [reviewSaving, setReviewSaving] = useState(false);
  const state = useRef({ dirty: false, saving: false });
  const initialLabel = result?.labelId || '';
  const initialLabels = JSON.stringify(result?.labelIds || []);
  useEffect(() => {
    setSelectedLabel(initialLabel);
    setSelectedLabels(JSON.parse(initialLabels));
    state.current = { dirty: false, saving: false };
  }, [sampleId, version.specVersionId, initialLabel, initialLabels]);
  useEffect(() => {
    setImage('');
    setEnergy(undefined);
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
      } else {
        const input = await labelingJson<EnergyInput>(
          `/projects/${project.projectId}/samples/${sampleId}/data`,
          { signal: controller.signal },
        );
        if (!controller.signal.aborted) setEnergy(input);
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
  if (!legacy && version.templateId === 'time-series-window')
    return (
      <TimeSeriesWindowEditor
        path={`/projects/${project.projectId}/samples/${sampleId}/task?specVersionId=${version.specVersionId}`}
        result={result?.result}
        labels={version.labels}
        readOnly={!onSave}
        instructions={version.instructions}
        onGuard={onGuard}
        onSave={onSave ? async (value) => onSave({ result: value }) : undefined}
      />
    );
  if (!legacy)
    return (
      <NativeEditor
        compact
        path={`/projects/${project.projectId}/samples/${sampleId}/task?specVersionId=${version.specVersionId}`}
        sampleId={sampleId}
        category={categoryOf(project)}
        result={result?.result || []}
        emptyReason={result?.emptyReason}
        onGuard={onGuard}
        reviewMode
        onSave={
          onSave
            ? async (values, done, emptyReason) => {
                if (!done) throw new Error('请完成修订后保存');
                await onSave({
                  result: values,
                  ...(emptyReason ? { emptyReason } : {}),
                });
              }
            : undefined
        }
      />
    );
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
            disabled={!selectedLabel || !state.current.dirty}
            onClick={() => {
              state.current.saving = true;
              setReviewSaving(true);
              void onSave({ labelId: selectedLabel })
                .then(() => { state.current.dirty = false; })
                .catch((reason: unknown) => { setError(describeLabelingError(reason)); })
                .finally(() => { state.current.saving = false; setReviewSaving(false); });
            }}
          >保存修订结果</Button>
        )}
      </div>
    ) : (
      <Spin />
    );
  if (project.taskType === 'IMAGE_MULTILABEL')
    return image ? (
      <div>
        <MultilabelImageEditor imageUrl={image} labels={version.labels} value={selectedLabels}
          onChange={onSave ? (ids) => {
            setSelectedLabels(ids);
            state.current.dirty = JSON.stringify([...ids].sort()) !== JSON.stringify([...JSON.parse(initialLabels)].sort());
          } : undefined}
          disabled={reviewSaving} />
        {onSave && <Button type="primary" style={{ marginTop: 12 }} loading={reviewSaving}
          disabled={!selectedLabels.length || !state.current.dirty}
          onClick={() => {
            state.current.saving = true;
            setReviewSaving(true);
            void onSave({ labelIds: [...selectedLabels].sort() })
              .then(() => { state.current.dirty = false; })
              .catch((reason: unknown) => { setError(describeLabelingError(reason)); })
              .finally(() => { state.current.saving = false; setReviewSaving(false); });
          }}>保存修订结果</Button>}
      </div>
    ) : <Spin />;
  return energy ? (
    <EnergyTaskEditor
      binding={version}
      input={energy}
      labels={version.labels}
      draft={{
        revision: 1,
        explicitDone: true,
        resultFormat: 'annotation-record-v1',
        result:
          result ||
          ({ schemaVersion: '1.0.0', annotations: [] } as EnergyResult),
      }}
      readOnly={!onSave}
      allowIncomplete={false}
      onStateChange={(next) => {
        state.current = next;
      }}
      onSave={async (value) => {
        if (!onSave) throw new Error('当前结果只读');
        await onSave(value.result);
        state.current = { dirty: false, saving: false };
        return {
          assignmentId: '',
          sampleId,
          revision: value.baseRevision + 1,
          explicitDone: true,
          resultFormat: 'annotation-record-v1',
          result: value.result,
        };
      }}
    />
  ) : (
    <Spin />
  );
}
