export function sampleMatches(sample, query) {
  const needle = query.trim().toLocaleLowerCase();
  return [
    sample.metadata?.displayName,
    sample.sourcePath,
    sample.metadata?.sourcePath,
  ].some(
    (value) =>
      typeof value === 'string' && value.toLocaleLowerCase().includes(needle),
  );
}
