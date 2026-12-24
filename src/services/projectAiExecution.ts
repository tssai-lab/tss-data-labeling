import { formatAiCandidateLabel } from './aiCandidateLabel.mjs';
import { labelingJson } from './labeling';
import type { LiveExecution } from './labelingOwner';
import { collectPages, type NativeProject, type NativeSample, type NativeSpec } from './nativeLabeling';
import type { DemoResult } from '@/pages/labeling/NativeAi';

export type ProjectAiHistoryEntry = Pick<LiveExecution,
  'executionId' | 'projectId' | 'specVersionId' | 'modelVersion' | 'status' | 'agentDisplayName'
> & { createdAt: string };

export type ProjectAiOutput = {
  sampleId: string;
  resultId: string | null;
  status: string;
  result: (Partial<NonNullable<DemoResult['windowResult']> & NonNullable<DemoResult['entityResult']>> & {
    labelId?: string;
    result?: { from_name?: string; value?: Record<string, unknown> }[];
  }) | null;
  confidence: number | null;
  errorMessage?: string;
  errorCode?: string;
  reviewable: boolean;
  rework?: { executionId: string; status: 'PUBLISHED' | 'FAILED' | 'CANCELLED' | 'SUPERSEDED'; reason?: string | null };
};

const reworkStatuses = {
  PUBLISHED: '重标已发布',
  FAILED: '重标执行失败',
  CANCELLED: '重标已取消',
  SUPERSEDED: '已被新结果替代',
} as const;

export type ProjectAiSession = {
  projectId: string;
  samples: NativeSample[];
  version: NativeSpec;
  config: { modelId: string; instructions: string };
  execution: LiveExecution;
  results: DemoResult[];
};

export type SavedReview = {
  sampleId: string;
  status: string;
  reason?: string;
  specVersionId?: string;
  executionId?: string | null;
  revisionExecutionId?: string | null;
  reworkExecutionId?: string | null;
  revision?: number;
  revisedResult?: Record<string, unknown> | null;
};

export async function listProjectAiExecutions(
  projectId: string,
  signal: AbortSignal,
): Promise<ProjectAiHistoryEntry[]> {
  const entries = await collectPages<ProjectAiHistoryEntry>(
    `/projects/${encodeURIComponent(projectId)}/ai-executions`, signal,
  );
  return entries.sort((left, right) =>
    (Date.parse(right.createdAt) || 0) - (Date.parse(left.createdAt) || 0)
    || right.executionId.localeCompare(left.executionId),
  );
}

export function projectAiResults(
  outputs: ProjectAiOutput[],
  samples: NativeSample[],
  version: NativeSpec,
  saved: SavedReview[] = [],
  executionId?: string,
): DemoResult[] {
  const samplesById = new Map(samples.map((sample) => [sample.sampleId, sample]));
  const versionReviews = saved.filter((review) =>
    !review.specVersionId || review.specVersionId === version.specVersionId,
  );
  const acceptedSamples = new Set(saved.filter((review) => review.status === 'ACCEPTED')
    .map((review) => review.sampleId));
  const reviews = new Map(versionReviews.filter((review) =>
    !executionId || review.executionId === executionId || review.revisionExecutionId === executionId
      || (review.status === 'NEEDS_REVISION' && review.reworkExecutionId === executionId),
  ).map((review) => [review.sampleId, review]));
  const revisions = new Map(versionReviews.map((review) => [review.sampleId, review.revision]));
  const labels = version.taskType === 'STRUCTURED'
    ? version.editorConfig?.entityLabels ?? version.labels : version.labels;
  return outputs.flatMap<DemoResult>((output) => {
    const sample = samplesById.get(output.sampleId);
    if (!sample || output.status === 'PENDING') return [];
    const succeeded = output.status === 'SUCCEEDED';
    const result = output.result;
    const rationale = result?.result?.find((entry) => entry.from_name === 'energy_rationale')?.value?.text;
    const review = reviews.get(output.sampleId);
    const revised = !!executionId && review?.revisionExecutionId === executionId;
    const rework = output.rework;
    const acceptedElsewhere = !!executionId && acceptedSamples.has(output.sampleId)
      && review?.status !== 'ACCEPTED';
    let status: DemoResult['status'] = output.status === 'CANCELLED' ? '已取消' : '执行失败';
    if (succeeded) {
      if (acceptedElsewhere && rework?.status !== 'SUPERSEDED') {
        status = '已采用其他候选';
      } else if (rework) {
        status = reworkStatuses[rework.status];
      } else if (review?.status === 'ACCEPTED') {
        status = '已确认';
      } else {
        status = review?.status === 'NEEDS_REVISION' ? '需重标' : '待核查';
      }
    }
    return [{
      sample,
      resultId: output.resultId || undefined,
      annotationResult: result ?? undefined,
      revisedResult: revised ? review?.revisedResult ?? undefined : undefined,
      reviewRevision: revisions.get(output.sampleId) ?? 0,
      windowResult: result?.schemaVersion && Array.isArray(result.windows)
        ? { ...result, schemaVersion: result.schemaVersion, windows: result.windows } : undefined,
      entityResult: result?.schemaVersion && Array.isArray(result.entities) && Array.isArray(result.relations)
        && ['structured-entity-result@1.0.0', 'semi-structured-relation-result@1.0.0'].includes(result.schemaVersion)
        ? { ...result, schemaVersion: result.schemaVersion, entities: result.entities, relations: result.relations } : undefined,
      label: succeeded ? formatAiCandidateLabel(result, version.editorConfig?.parsedConfig, labels) : '—',
      rationale: Array.isArray(rationale)
        ? rationale.filter((line) => typeof line === 'string').join('\n') : undefined,
      confidence: output.confidence,
      status,
      reviewable: output.reviewable && !rework && !acceptedElsewhere,
      reworkExecutionId: rework?.executionId,
      reason: succeeded ? rework?.reason ?? review?.reason
        : status === '执行失败' ? [output.errorMessage, output.errorCode].filter(Boolean).join(' · ') : undefined,
    }];
  });
}

export async function loadProjectAiExecution(
  project: NativeProject,
  samples: NativeSample[],
  executionId: string,
  signal: AbortSignal,
): Promise<ProjectAiSession> {
  const path = `/ai-executions/${encodeURIComponent(executionId)}`;
  const execution = await labelingJson<LiveExecution>(path, { signal });
  if (execution.projectId !== project.projectId || execution.executionId !== executionId)
    throw new Error('AI 执行记录不属于当前项目，已停止读取。');
  const version = project.specVersions.find((item) => item.specVersionId === execution.specVersionId);
  if (!version) throw new Error('找不到该次 AI 执行使用的标注规范，请刷新后重试。');
  const [outputs, rounds, reviews] = await Promise.all([
    collectPages<ProjectAiOutput>(`${path}/results`, signal),
    collectPages<{ roundId: string; instructions?: string }>(
      `/projects/${encodeURIComponent(project.projectId)}/rounds`, signal,
    ),
    ['SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(execution.status)
      ? collectPages<SavedReview & { executionId: string | null; specVersionId: string }>(
        `/projects/${encodeURIComponent(project.projectId)}/sample-reviews`, signal,
      ) : Promise.resolve([]),
  ]);
  // 执行范围由服务端结果成员恢复，不能把整个项目或浏览器缓存当作本轮范围。
  const scope = new Set(outputs.map((output) => output.sampleId));
  const chosen = samples.filter((sample) => scope.has(sample.sampleId));
  if (scope.size !== execution.sampleCount || chosen.length !== scope.size)
    throw new Error('AI 执行的样本范围不完整，请刷新项目后重试。');
  const round = rounds.find((item) => item.roundId === execution.roundId);
  if (!round) throw new Error('找不到该次 AI 执行的发布记录，请刷新后重试。');
  return {
    projectId: project.projectId,
    samples: chosen,
    version,
    config: { modelId: execution.modelVersion, instructions: round.instructions || '' },
    execution,
    results: projectAiResults(outputs, chosen, version, reviews, execution.executionId),
  };
}
