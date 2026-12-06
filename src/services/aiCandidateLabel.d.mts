export type ParsedLabelConfig = Record<
  string,
  { labels_attrs?: Record<string, { value?: string }> }
>;

export function formatAiCandidateLabel(
  candidate?: {
    labelId?: string;
    labelIds?: string[];
    marks?: { labelId: string }[];
    relations?: { labelId: string }[];
    windows?: { labelId: string }[];
    entities?: { labelId: string }[];
    result?: { from_name?: string; value?: Record<string, unknown> }[];
  } | null,
  parsedConfig?: ParsedLabelConfig,
  labels?: readonly { id: string; name: string }[],
): string;
