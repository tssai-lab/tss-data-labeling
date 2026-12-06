export function sampleMatches(
  sample: {
    sourcePath?: string;
    metadata?: { displayName?: string; sourcePath?: string };
  },
  query: string,
): boolean;
