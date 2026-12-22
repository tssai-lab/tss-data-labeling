import { Alert, Button, Card, Empty, Select, Space, Spin } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { describeLabelingError } from '@/services/labeling';
import type { NativeProject, NativeSample } from '@/services/nativeLabeling';
import {
  listProjectAiExecutions,
  loadProjectAiExecution,
  type ProjectAiHistoryEntry,
  type ProjectAiSession,
} from '@/services/projectAiExecution';
import NativeAi from './NativeAi';
import { labelingDateTime, specVersionName } from './presentation';

export default function ProjectAiExecution({
  project, samples, session, requestedExecutionId, onSession, onExecutionChange, onReview, onStart,
}: {
  project: NativeProject;
  samples: NativeSample[];
  session?: ProjectAiSession;
  requestedExecutionId?: string;
  onSession: (session: ProjectAiSession) => void;
  onExecutionChange: (id: string) => void;
  onReview: () => void;
  onStart: () => void;
}) {
  const [entries, setEntries] = useState<ProjectAiHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setError('');
    void (async () => {
      const history = await listProjectAiExecutions(project.projectId, abort.signal);
      if (abort.signal.aborted) return;
      setEntries(history);
      let cachedId: string | undefined;
      try {
        const cached = sessionStorage.getItem(`labeling-prelabel:${project.projectId}`);
        cachedId = cached ? JSON.parse(cached).executionId : undefined;
      } catch {
        // 临时缓存不可用时仍从服务端恢复，只把有效缓存用于记住上次选择。
      }
      const current = sessionRef.current;
      const preferred = requestedExecutionId
        || (current?.projectId === project.projectId ? current.execution.executionId : undefined);
      const selected = preferred ? history.find((entry) => entry.executionId === preferred)
        : history.find((entry) => entry.executionId === cachedId) || history[0];
      if (preferred && !selected) throw new Error('当前项目中找不到指定的 AI 执行记录，请选择其他执行。');
      if (!selected) return;
      if (current?.projectId === project.projectId
          && current.execution.executionId === selected.executionId && retry === 0) return;
      const restored = await loadProjectAiExecution(project, samples, selected.executionId, abort.signal);
      if (abort.signal.aborted) return;
      onSession(restored);
      try {
        sessionStorage.setItem(`labeling-prelabel:${project.projectId}`, JSON.stringify({
          executionId: restored.execution.executionId,
        }));
      } catch {
        // 写入选择偏好失败不影响服务端历史记录的查看。
      }
    })().catch((reason) => {
      if (!abort.signal.aborted) setError(describeLabelingError(reason));
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [project, samples, requestedExecutionId, retry, onSession]);

  const current = session?.projectId === project.projectId
    && (!requestedExecutionId || session.execution.executionId === requestedExecutionId)
    && entries.some((entry) => entry.executionId === session.execution.executionId) ? session : undefined;
  const execution = current?.execution;
  const selectionPending = Boolean(requestedExecutionId && !current && !error);
  return <Space direction="vertical" size="middle" style={{ width: '100%' }}>
    <Card size="small" title="AI 执行记录" extra={<Button disabled={loading} onClick={() => setRetry((value) => value + 1)}>刷新</Button>}>
      <Select aria-label="选择 AI 执行记录" style={{ width: '100%' }} loading={loading}
        disabled={loading || !entries.length} placeholder="暂无 AI 执行记录"
        value={requestedExecutionId || execution?.executionId}
        onChange={onExecutionChange}
        options={entries.map((entry) => ({
          value: entry.executionId,
          label: `${labelingDateTime(entry.createdAt)} · ${entry.modelVersion} · ${specVersionName(project.specVersions.find((version) => version.specVersionId === entry.specVersionId)?.versionNo)} · ${entry.executionId.slice(0, 8)}`,
        }))} />
    </Card>
    {loading || selectionPending ? <Spin tip="正在读取真实 AI 执行记录"><div style={{ minHeight: 120 }} /></Spin>
      : error ? <Alert showIcon type="error" message="AI 执行记录读取失败" description={error}
        action={<Button onClick={() => setRetry((value) => value + 1)}>重试读取</Button>} />
      : current && execution ? <NativeAi
        project={project} selectedSamples={current.samples} version={current.version}
        execution={current.config} results={current.results}
        processedSampleCount={execution.sampleCount - execution.pendingCount}
        progress={Math.max(0, Math.min(100, Math.floor(100 * (execution.sampleCount - execution.pendingCount) / Math.max(1, execution.sampleCount))))}
        running={!['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(execution.status)}
        executionStatus={execution.status} executionSampleCount={execution.sampleCount}
        stageProgress={execution.stageProgress} confidenceDescription={execution.confidenceDescription}
        onReview={onReview} />
      : <Empty description="当前项目暂无 AI 执行记录。"><Button onClick={onStart}>前往发布任务</Button></Empty>}
  </Space>;
}
