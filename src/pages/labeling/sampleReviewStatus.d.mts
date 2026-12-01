export type ProjectSampleStatus =
  | 'ACCEPTED'
  | 'UNREVIEWED'
  | 'NEEDS_REVISION'
  | 'NOT_ANNOTATED';

export function getProjectSampleStatus(
  candidateSpecVersionIds: string[],
  reviews: { specVersionId: string; status: string }[],
): ProjectSampleStatus;
