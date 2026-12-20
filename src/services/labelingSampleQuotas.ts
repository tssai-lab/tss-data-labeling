import { labelingJson } from './labeling';

export type SampleQuota = {
  category: 'IMAGE' | 'TIME_SERIES' | 'STRUCTURED' | 'SEMI_STRUCTURED';
  limitSamples: number;
  usedSamples: number;
  remainingSamples: number;
};

export function getSampleQuotas(signal?: AbortSignal): Promise<SampleQuota[]> {
  return labelingJson<SampleQuota[]>('/me/sample-quotas', { signal });
}
