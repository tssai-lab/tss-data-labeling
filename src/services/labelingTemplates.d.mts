export type TaskBinding = {
  templateId?: string;
  templateVersion?: string;
  taskType?: string;
  editorKey?: string;
  inputFormat?: string;
  resultFormat?: string | null;
  inputSchemaId?: string;
  resultSchemaId?: string;
  categoryId?: string;
  categoryVersion?: string;
};
export type TaskTemplate = {
  id: string;
  version: string;
  name: string;
  taskType: string;
  inputFormat: string;
  resultFormat: string;
  editorKey: string;
  enabled: boolean;
  inputSchemaId?: string;
  resultSchemaId?: string;
  categoryId?: string;
  categoryVersion?: string;
  projectCreation?: boolean;
};
export const taskTemplates: readonly TaskTemplate[];
export function taskTypeFilterKey(taskType: string): string;
export function resolveTaskTemplate(
  binding?: TaskBinding,
  options?: { preview?: boolean },
): TaskTemplate;
export function assertClassificationWork(
  work: TaskBinding & { specification?: TaskBinding; items?: TaskBinding[] },
): TaskTemplate;

export function createTaskPluginRegistry(definitions: readonly TaskTemplate[]): { templates: readonly TaskTemplate[]; resolve: typeof resolveTaskTemplate };
export type RegisteredTaskPlugin = TaskBinding & {
  templateId: string;
  templateVersion: string;
  taskType: string;
  name?: string;
  enabled: boolean;
  defaultVersion?: boolean;
  creationAvailable?: boolean;
  capabilities?: { importer: boolean; inputReader: boolean; resultValidator: boolean; completion: boolean; exporter: boolean };
  capabilityContracts?: {
    id: string;
    version: string;
    name: string;
    required: boolean;
    status: 'READY' | 'UNAVAILABLE';
  }[];
};
export type AvailableTaskPlugin = RegisteredTaskPlugin & { key: string; name: string; installed: boolean; unavailableReason: string };
export function availableTaskPlugins(catalogue: RegisteredTaskPlugin[]): AvailableTaskPlugin[];
export type ProjectTaskType = AvailableTaskPlugin & { description: string; categoryTemplateId: string };
export type RegisteredTaskCategory = { categoryId: string; categoryVersion: string; name: string; inputFormat: string; inputSchemaId: string; enabled: boolean };
export const taskCategoryPlugins: readonly RegisteredTaskCategory[];
export function availableProjectTypes(catalogue: RegisteredTaskPlugin[], categories?: RegisteredTaskCategory[]): ProjectTaskType[];
