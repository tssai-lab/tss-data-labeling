import { copySpecificationDraft } from './specificationDraft';
import { labelingJson, operationKey } from './labeling';
export type BusinessPreset = {
  id: string;
  name: string;
  taskType: string;
  templateId: string;
  templateVersion: string;
  labels: { id: string; name: string }[];
  instructions: string;
  entityLabels?: { id: string; name: string }[];
  completion?: { allowEmpty?: boolean };
  revision: number;
  enabled: boolean;
};
export type StoredBusinessTemplate = Omit<
  BusinessPreset,
  'labels' | 'instructions' | 'entityLabels' | 'completion'
> & {
  configuration: Pick<
    BusinessPreset,
    'labels' | 'instructions' | 'entityLabels' | 'completion'
  >;
};
export const businessTemplates = {
  list: (taskType: string, admin: boolean, signal?: AbortSignal) =>
    labelingJson<StoredBusinessTemplate[]>(
      `${admin ? '/admin' : ''}/business-templates?taskType=${encodeURIComponent(taskType)}`,
      { signal },
    ),
  save: (value: BusinessPreset, copy: boolean, key = operationKey()) => {
    const configuration = copySpecificationDraft({ ...value, entityLabels: value.templateId === 'structured-entity-extraction' ? value.labels : value.entityLabels });
    return labelingJson(
      `${copy ? '/admin/business-templates' : `/admin/business-templates/${encodeURIComponent(value.id)}`}`,
      {
        method: copy ? 'POST' : 'PUT',
        headers: { 'Idempotency-Key': key },
        body: JSON.stringify({
          name: value.name,
          taskType: value.taskType,
          templateId: value.templateId,
          templateVersion: value.templateVersion,
          configuration,
          enabled: value.enabled,
          baseRevision: value.revision,
        }),
      },
    );
  },
};
