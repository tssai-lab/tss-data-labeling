export function getProjectSampleStatus(candidateSpecVersionIds, reviews) {
  const statusByVersion = new Map(
    reviews.map((review) => [review.specVersionId, review.status]),
  );

  if (reviews.some((review) => review.status === 'ACCEPTED')) return 'ACCEPTED';
  if (
    candidateSpecVersionIds.some(
      (specVersionId) =>
        !['NEEDS_REVISION', 'ACCEPTED'].includes(
          statusByVersion.get(specVersionId) || '',
        ),
    )
  )
    return 'UNREVIEWED';
  if (reviews.some((review) => review.status === 'NEEDS_REVISION'))
    return 'NEEDS_REVISION';
  return 'NOT_ANNOTATED';
}
