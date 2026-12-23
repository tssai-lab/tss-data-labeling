import type { ParsedLabelConfig } from './aiCandidateLabel.mjs';
import {
  labelingJson,
  type Page,
  type Project,
  type SpecVersion,
} from './labeling';
export function setNativeField(
  data: Record<string, unknown>,
  field: string,
  value: unknown,
) {
  if (Object.hasOwn(data, field)) {
    Object.defineProperty(data, field, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    return;
  }
  const keys = field.replace(/\[(\d+)\]/g, '.$1').split('.');
  let node: Record<string, unknown> = data;
  for (const key of keys.slice(0, -1)) {
    if (
      !Object.hasOwn(node, key) ||
      !node[key] ||
      typeof node[key] !== 'object'
    )
      Object.defineProperty(node, key, {
        value: {},
        enumerable: true,
        configurable: true,
        writable: true,
      });
    node = node[key] as Record<string, unknown>;
  }
  Object.defineProperty(node, keys[keys.length - 1], {
    value,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}
export type NativeSpec = SpecVersion & {
  taskType: string;
  schemaVersion: string;
  editorConfig: {
    aiPrompt?: string;
    labelConfig?: string;
    templateId?: string;
    templateVersion?: string;
    completion?: { allowEmpty?: boolean };
    energyRules?: {
      lowDailyPercent: number; highDailyPercent: number; spikePercent: number; dropPercent: number;
      version?: string; status?: string;
    };
    entityLabels?: { id: string; name: string }[];
    validation?: {
      schema?: Record<string, unknown>;
      blockOnErrors?: boolean;
      fieldMapping?: Record<string, string>;
    };
    configSha256?: string;
    parsedConfig?: ParsedLabelConfig;
    pluginVersion?: string;
    capabilities?: {
      version: string;
      controls: string[];
      aiAvailable: boolean;
    };
  };
};
export type NativeProject = Omit<Project, 'specVersions'> & {
  specVersions: NativeSpec[];
};
export type CsvTimeSeriesMapping = {
  timeColumn: string;
  channelColumns: string[];
  groupColumns?: string[];
  timeType: 'number' | 'timestamp';
  timezone?: string;
  timeUnit?: string;
  fieldName?: string;
  units?: Record<string, string>;
  delimiter?: string;
};
export type CsvTimeSeriesMappingState = {
  config: CsvTimeSeriesMapping;
  previewResourceIds: string[];
  sourceSha256: string;
};
export type NativeSample = {
  sampleId: string;
  batchId: string;
  sourcePath: string;
  mediaType: string;
  contentSha256: string;
  metadata: {
    inputFormat?: string;
    datasetVersion?: string;
    sourceTaskId?: string;
    pointCount?: number;
    startTime?: number;
    endTime?: number;
    displayName?: string;
    record?: Record<string, unknown>;
    sourcePath?: string;
    sourceRow?: number;
    sheet?: string;
    raw?: string;
    columns?: string[];
    inputFields?: string[];
    rowCount?: number;
    sizeBytes?: number;
    previewRows?: string[][];
    delimiter?: string;
    csvMapping?: CsvTimeSeriesMappingState;
  };
};
export type InputResource = Omit<NativeSample, 'sampleId'> & {
  resourceId: string;
};
export type NativeContext = {
  task: { id: string; data: Record<string, unknown> };
  resources: { field: string; url: string; mediaType: string }[];
  editorConfig?: { labelConfig?: string; completion?: { allowEmpty?: boolean } };
  sourcePath: string;
  displayName?: string;
};
export const categoryOf = (project: {
  taskType: string;
}): 'Time Series Analysis' | 'Computer Vision' | 'Structured Data' | 'Semi-structured Data' => {
  if (['TIME_SERIES', 'TIMESERIES_ANNOTATION'].includes(project.taskType)) return 'Time Series Analysis';
  if (project.taskType === 'STRUCTURED') return 'Structured Data';
  if (project.taskType === 'SEMI_STRUCTURED') return 'Semi-structured Data';
  return 'Computer Vision';
};
export async function collectPages<T>(
  path: string,
  signal?: AbortSignal,
  onProgress?: (loadedCount: number) => void,
): Promise<T[]> {
  const records: T[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({
      limit: '100',
      ...(cursor ? { cursor } : {}),
    });
    const page: Page<T> = await labelingJson(
      `${path}${path.includes('?') ? '&' : '?'}${query}`,
      { signal },
    );
    records.push(...page.items);
    if (!signal?.aborted) onProgress?.(records.length);
    cursor = page.nextCursor;
  } while (cursor);
  return records;
}
