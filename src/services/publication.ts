import { labelingJson, post } from './labeling';
import { collectPages } from './nativeLabeling';
import type { SelectionItem } from './labelingWorkflow';
import type { LiveExecution } from './labelingOwner';

export type GroupExecution = LiveExecution & { agentConfigId: string };
export type PublicationReceipt = {
  publicationGroupId: string; selectionId: string; specVersionId: string; sampleCount: number;
  sampleIds?: string[]; humanStatus?: string; createdAt?: string; createdByName?: string; intent?: string;
  humanPlan: { packages: { packageId: string; sampleCount: number }[] } | null;
  executions: GroupExecution[];
};
export const publicationApi = {
  items: (selectionId: string) => collectPages<SelectionItem>(`/result-selections/${encodeURIComponent(selectionId)}/items`),
  publish: (projectId: string, body: object, key: string) => post<PublicationReceipt>(
    `/projects/${encodeURIComponent(projectId)}/publication-groups`, body, key),
  get: (projectId: string, groupId: string) => labelingJson<PublicationReceipt>(
    `/projects/${encodeURIComponent(projectId)}/publication-groups/${encodeURIComponent(groupId)}`),
};
