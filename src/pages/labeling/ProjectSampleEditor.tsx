import { Alert, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { describeLabelingError, labelingBlob, labelingJson, sampleBlob } from '@/services/labeling';
import type { NativeProject, NativeSpec } from '@/services/nativeLabeling';
import { editorBinding } from '@/services/editorBinding';
import FrozenResultEditor from './FrozenResultEditor';

export default function ProjectSampleEditor({ project, version, sampleId, result, onSave, onGuard }: {
  project: NativeProject; version: NativeSpec; sampleId: string; result?: any;
  onSave?: (result: any) => Promise<void>; onGuard?: (guard: () => boolean) => void;
}) {
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const resolved = editorBinding(version);
  const imageEditor = ['image-classification-editor', 'image-multilabel-editor'].includes(resolved.binding?.editorKey || '');
  useEffect(() => {
    setImage(''); setError('');
    if (!imageEditor) return;
    const abort = new AbortController();
    let url = '';
    void (async () => {
      let inputError: unknown;
      let resource: { url: string; mediaType: string } | undefined;
      try {
        const input = await labelingJson<{ resources?: { url: string; mediaType: string }[] }>(
          `/projects/${project.projectId}/samples/${sampleId}/native-input`, { signal: abort.signal });
        resource = input.resources?.find(item => item.mediaType.startsWith('image/'));
      } catch (reason) { if (abort.signal.aborted) return; inputError = reason; }
      try {
        const blob = resource ? await labelingBlob(resource.url.replace('/api/labeling/v1', ''), abort.signal)
          : await sampleBlob(project.projectId, sampleId, abort.signal);
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(blob); setImage(url);
      } catch (reason) {
        if (inputError) throw new Error(`图片预览失败。原生样本接口：${describeLabelingError(inputError)}；图片文件接口：${describeLabelingError(reason)}`);
        throw reason;
      }
    })().catch(reason => { if (!abort.signal.aborted) setError(describeLabelingError(reason)); });
    return () => { abort.abort(); if (url) URL.revokeObjectURL(url); };
  }, [imageEditor, project.projectId, sampleId]);
  if (version.schemaVersion === 'label-studio-v1')
    return <Alert type="warning" showIcon message="历史规范已停用" description="历史结果仍保留，当前平台不提供旧 XML 规范编辑器。" />;
  if (project.taskType === 'TIMESERIES_ANNOTATION')
    return <Alert type="warning" showIcon message="旧时序任务已停用" />;
  if (error) return <Alert type="error" showIcon message={error} />;
  if (imageEditor && !image) return <Spin />;
  return <FrozenResultEditor key={`${sampleId}:${version.specVersionId}`} spec={version}
    path={`/projects/${project.projectId}/samples/${sampleId}/data`} imageUrl={image} result={result}
    readOnly={!onSave} onSave={onSave ? async value => onSave(value) : undefined} onGuard={onGuard} />;
}
