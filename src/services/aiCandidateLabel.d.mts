export type ParsedLabelConfig = Record<
  string,
  { labels_attrs?: Record<string, { value?: string }> }
>;

export function formatAiEntityMentions(
  entities: readonly { id: string; path: string; start: number; end: number; labelId: string }[],
  record: unknown,
  labels?: readonly { id: string; name: string }[],
): { id: string; text: string }[];

export function formatAiCandidateLabel(
  candidate?: {
    labelId?: string;
    windows?: { labelId: string }[];
    entities?: { labelId: string }[];
    result?: { from_name?: string; value?: Record<string, unknown> }[];
  } | null,
  parsedConfig?: ParsedLabelConfig,
  labels?: readonly { id: string; name: string }[],
): string;
