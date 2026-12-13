import { labelingJson, operationKey } from './labeling';

export type AssistantSample = {
  assignmentId: string;
  sampleId: string;
  specVersionId: string;
};

function request(
  sample: AssistantSample,
  action: 'suggestions' | 'questions',
  data: { question?: string },
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  const assignment = encodeURIComponent(sample.assignmentId);
  const id = encodeURIComponent(sample.sampleId);
  return labelingJson('/assignments/' + assignment + '/samples/' + id + '/assistant/' + action, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Idempotency-Key': operationKey(),
    },
    body: JSON.stringify({ specVersionId: sample.specVersionId, ...data }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(110_000)]),
  });
}

export async function requestClassificationSuggestion(
  sample: AssistantSample,
  signal: AbortSignal,
): Promise<string | null> {
  const { result } = await request(sample, 'suggestions', {}, signal);
  if (result === null) return null;
  if (!result || typeof result !== 'object' || !('labelId' in result) ||
      typeof result.labelId !== 'string' || !result.labelId.trim()) {
    throw new Error('助手返回的分类建议格式无效');
  }
  return result.labelId;
}

export async function askLabelingAssistant(
  sample: AssistantSample,
  question: string,
  signal: AbortSignal,
): Promise<string> {
  const { answer } = await request(sample, 'questions', { question }, signal);
  if (typeof answer !== 'string' || !answer.trim()) {
    throw new Error('助手未返回可显示的回答');
  }
  return answer.trim();
}
