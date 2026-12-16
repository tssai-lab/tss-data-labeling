import { labelingJson, operationKey } from './labeling';

export type AssistantSample = {
  assignmentId: string;
  sampleId: string;
  specVersionId: string;
};

type AssistantModel = { connectionId: string; modelVersion: string };

export async function listAssistantModels(signal: AbortSignal): Promise<AssistantModel[]> {
  const models = await labelingJson<(AssistantModel & { protocol?: string })[]>('/model-connections', { signal });
  if (!Array.isArray(models)) throw new Error('在线模型列表格式异常');
  return models.filter((model) => model?.protocol === 'openai-chat' && model.connectionId && model.modelVersion);
}

function request(
  sample: AssistantSample,
  connectionId: string,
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
    body: JSON.stringify({ specVersionId: sample.specVersionId, connectionId, ...data }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(110_000)]),
  });
}

export async function requestAnnotationSuggestion(
  sample: AssistantSample,
  connectionId: string,
  signal: AbortSignal,
): Promise<Record<string, unknown> | null> {
  const { result } = await request(sample, connectionId, 'suggestions', {}, signal);
  if (result === null) return null;
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('助手返回的标注建议格式无效');
  }
  return result as Record<string, unknown>;
}

export async function askLabelingAssistant(
  sample: AssistantSample,
  connectionId: string,
  question: string,
  signal: AbortSignal,
): Promise<string> {
  const { answer } = await request(sample, connectionId, 'questions', { question }, signal);
  if (typeof answer !== 'string' || !answer.trim()) {
    throw new Error('助手未返回可显示的回答');
  }
  return answer.trim();
}
