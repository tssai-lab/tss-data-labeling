import type { Label, Page } from './labeling';
import { labelingJson, pageQuery, post } from './labeling';
import type { TaskBinding } from './labelingTemplates.mjs';

export type LabelingIdentity = {
  actorId: string;
  labelingAdmin: boolean;
  canCreateProject: boolean;
  canAnnotate: boolean;
};
export type Package = {
  packageId: string;
  roundId?: string;
  projectId: string;
  projectName: string;
  taskType: string;
  instructions?: string;
  publishedAt: string;
  sampleCount: number;
  requiredCount: number;
  remainingSlots: number;
};
export type Assignment = {
  assignmentId: string;
  roundId?: string;
  packageId: string;
  projectId?: string;
  slotNo: number;
  status: string;
  revision: number;
  claimedAt?: string;
};
export type Plan = {
  planId: string;
  projectId: string;
  specVersionId: string;
  status: string;
  selectionHash: string;
  sampleCount: number;
  packageSampleCounts: number[];
  totalWorkload: number;
  executionMode?: 'HUMAN_POOL' | 'AI_AGENT' | 'MIXED';
  annotatorsPerSample?: number;
  aiAgentIds?: string[];
  annotatorRoster?: AnnotatorSelection[];
  assignmentPolicy?: Record<string, unknown>;
  workflowSnapshot?: Record<string, unknown>;
  aiExecutions?: {
    executionId: string;
    roundId: string;
    agentActorId: string;
    modelVersion: string;
    status: string;
  }[];
  packages: {
    packageId: string | null;
    roundId?: string;
    sequenceNo: number;
    sampleCount: number;
    requiredCount: number;
  }[];
};
export type AnnotatorSelection = {
  providerId: string;
  providerVersion: string;
  count: number;
  agentIds: string[];
};
export type ClassificationResult = {
  labelId?: string;
  labelIds?: string[];
  schemaVersion?: string;
  annotations?: import('./labelingEnergy.mjs').EnergyAnnotation[];
  windows?: { id: string; startTime: number; endTime: number; labelId: string; kind: 'DAY' | 'POINT' | 'INTERVAL' }[];
  entities?: { id: string; path: string; start: number; end: number; labelId: string }[];
  relations?: { from: string; to: string; labelId: string }[];
  notes?: string;
  confidence?: number | null;
};
export type WorkSample = TaskBinding & {
  sampleId: string;
  sourcePath: string;
  ordinal: number;
  mediaType: string;
  historicalResults?: any[];
  referenceResultId?: string;
  referenceResult?: {
    resultFormat: string;
    result: ClassificationResult;
    resultId?: string;
    sourceKind: 'HUMAN' | 'AI' | 'OWNER' | 'AGGREGATION';
  } | null;
  sourceKind?: 'HUMAN' | 'AI' | 'OWNER' | 'AGGREGATION';
  modelVersion?: string;
  confidence?: number | null;
  draftRevision: number | null;
  explicitDone: boolean | null;
  resultFormat: string | null;
  result: ClassificationResult | null;
};
export type WorkPage = Page<WorkSample> &
  TaskBinding & {
    assignmentId: string;
    packageId: string;
    roundId?: string;
    roundInstructions?: string;
    status: string;
    readOnly: boolean;
    specification: TaskBinding & {
      specVersionId: string;
      labels: Label[];
      instructions: string;
      editorConfig?: { completion?: { allowEmpty?: boolean }; energyRules?: {
        lowDailyPercent: number; highDailyPercent: number; spikePercent: number; dropPercent: number;
      } };
    };
  };
export type Draft = {
  assignmentId: string;
  sampleId: string;
  revision: number;
  savedAt: string | null;
  explicitDone: boolean;
  resultFormat: 'image-classification-v1' | 'image-multilabel-v1';
  result: ClassificationResult;
};
export type RevisionItem = { sampleId: string; revision: number };
export type SubmissionReceipt = {
  submissionId: string;
  roundId?: string;
  assignmentId: string;
  status: 'SUBMITTED';
  sampleCount: number;
};
export type SubmissionSummary = {
  submissionId: string;
  roundId?: string;
  assignmentId: string;
  packageId: string;
  submittedBy: string;
  submittedAt: string;
};
export type Submission = SubmissionSummary & {
  projectId: string;
  specVersionId: string;
  contentHash: string;
  items: {
    sampleId: string;
    resultId?: string;
    revision: number;
    resultFormat: string;
    result: ClassificationResult;
  }[];
};

export const tasks = {
  mySubmissions: (cursor?: string | null, signal?: AbortSignal) =>
    labelingJson<
      Page<SubmissionSummary & { projectId: string; specVersionId: string }>
    >(`/me/submissions?${pageQuery(cursor)}`, { signal }),
  me: (signal?: AbortSignal) =>
    labelingJson<LabelingIdentity>('/me', { signal }),
  pool: (cursor?: string | null, signal?: AbortSignal, limit = 20) => {
    const query = new URLSearchParams(pageQuery(cursor));
    query.set('limit', String(limit));
    return labelingJson<Page<Package>>(`/task-pool?${query}`, { signal });
  },
  mine: (cursor?: string | null, signal?: AbortSignal) =>
    labelingJson<Page<Assignment>>(
      `/assignments?scope=mine&${pageQuery(cursor)}`,
      { signal },
    ),
  claim: (id: string, key: string) =>
    post<Assignment>(`/packages/${encodeURIComponent(id)}/claims`, {}, key),
  claimRound: (id: string, key: string) =>
    post<Assignment>(`/rounds/${encodeURIComponent(id)}/claims`, {}, key),
  release: (id: string, baseRevision: number, reason: string, key: string) =>
    post<Pick<Assignment, 'assignmentId' | 'status' | 'revision'>>(
      `/assignments/${encodeURIComponent(id)}/release`,
      { baseRevision, reason },
      key,
    ),
  plan: (
    projectId: string,
    body: {
      batchId: string;
      specVersionId: string;
      packageSize: number;
      annotatorsPerSample: number;
      executionMode?: 'HUMAN_POOL' | 'AI_AGENT' | 'MIXED';
      aiAgentIds?: string[];
      annotatorRoster?: AnnotatorSelection[];
    },
    key: string,
  ) =>
    post<Plan>(
      `/projects/${encodeURIComponent(projectId)}/package-plans`,
      body,
      key,
    ),
  getPlan: (id: string, signal?: AbortSignal) =>
    labelingJson<Plan>(`/package-plans/${encodeURIComponent(id)}`, { signal }),
  publish: (plan: Plan, key: string) =>
    post<Plan>(
      `/package-plans/${encodeURIComponent(plan.planId)}/publish`,
      { selectionHash: plan.selectionHash },
      key,
    ),
  draft: (assignmentId: string, sampleId: string, signal?: AbortSignal) =>
    labelingJson<Draft>(
      `/assignments/${encodeURIComponent(assignmentId)}/drafts/${encodeURIComponent(sampleId)}`,
      { signal },
    ),
  save: (
    assignmentId: string,
    sampleId: string,
    baseRevision: number,
    labelId: string,
    explicitDone = Boolean(labelId),
  ) =>
    labelingJson<Draft>(
      `/assignments/${encodeURIComponent(assignmentId)}/drafts/${encodeURIComponent(sampleId)}`,
      {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          baseRevision,
          explicitDone,
          resultFormat: 'image-classification-v1',
          result: labelId ? { labelId } : {},
        }),
      },
    ),
  saveResult: (
    assignmentId: string,
    sampleId: string,
    baseRevision: number,
    resultFormat: 'image-classification-v1' | 'image-multilabel-v1',
    result: ClassificationResult,
    explicitDone: boolean,
  ) => labelingJson<Draft>(
    `/assignments/${encodeURIComponent(assignmentId)}/drafts/${encodeURIComponent(sampleId)}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRevision, explicitDone, resultFormat, result }),
    },
  ),
  submit: (assignmentId: string, items: RevisionItem[], key: string) =>
    post<SubmissionReceipt>(
      `/assignments/${encodeURIComponent(assignmentId)}/submissions`,
      { items },
      key,
    ),
  submissions: (
    projectId: string,
    cursor?: string | null,
    signal?: AbortSignal,
  ) =>
    labelingJson<Page<SubmissionSummary>>(
      `/projects/${encodeURIComponent(projectId)}/submissions?${pageQuery(cursor)}`,
      { signal },
    ),
  submission: (id: string, signal?: AbortSignal) =>
    labelingJson<Submission>(`/submissions/${encodeURIComponent(id)}`, {
      signal,
    }),
};

/** Load the entire package, including all pages, before preparing a submission. */
export async function allWorkItems(
  assignmentId: string,
  signal?: AbortSignal,
): Promise<WorkPage> {
  const bindingKeys = [
    'templateId',
    'templateVersion',
    'inputFormat',
    'resultFormat',
    'editorKey',
    'inputSchemaId',
    'resultSchemaId',
    'taskType',
  ] as const;
  const bindingChanged = (left: TaskBinding, right: TaskBinding) =>
    bindingKeys.some((key) => left[key] !== right[key]);
  let result: WorkPage | undefined;
  let cursor: string | null = null;
  const cursors = new Set<string>();
  const ids = new Set<string>();
  do {
    const page: WorkPage = await labelingJson<WorkPage>(
      `/assignments/${encodeURIComponent(assignmentId)}/items?${pageQuery(cursor)}`,
      { signal },
    );
    if (
      page.assignmentId !== assignmentId ||
      !Array.isArray(page.items) ||
      (result &&
        (result.packageId !== page.packageId ||
          result.roundId !== page.roundId ||
          result.specification.specVersionId !==
            page.specification.specVersionId ||
          result.status !== page.status ||
          result.readOnly !== page.readOnly ||
          bindingChanged(result, page) ||
          bindingChanged(result.specification, page.specification)))
    ) {
      throw new Error('任务包在读取期间发生变化，请重新加载');
    }
    for (const item of page.items) {
      if (ids.has(item.sampleId))
        throw new Error('任务包包含重复样本，请重新加载');
      ids.add(item.sampleId);
    }
    result = result
      ? {
          ...result,
          items: [...result.items, ...page.items],
          nextCursor: page.nextCursor,
        }
      : page;
    cursor = page.nextCursor;
    if (cursor) {
      if (cursors.has(cursor))
        throw new Error('分页游标重复，请重新加载任务包');
      cursors.add(cursor);
    }
  } while (cursor);
  if (!result) throw new Error('任务包读取失败');
  return result;
}
