export type ReworkScope = {
  ids: string[];
  references: Record<string, string>;
  referenceKind: 'HUMAN_SUBMISSION' | 'RESULT_CANDIDATE';
  specVersionId: string;
};
export function publicationReference(
  scope: ReworkScope | undefined,
  sampleId: string,
) {
  if (!scope) return undefined;
  const id = scope.references[sampleId];
  if (!scope.ids.includes(sampleId) || !id)
    throw new Error('重标样本缺少上一轮参考结果，请返回核查重新准备');
  return { kind: scope.referenceKind, id };
}
