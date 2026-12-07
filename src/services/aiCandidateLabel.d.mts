export type ParsedLabelConfig = Record<
  string,
  { labels_attrs?: Record<string, { value?: string }> }
>;
type CandidateEntity = { id: string; path: string; start: number; end: number; labelId: string };

export function formatAiEntityMentions(
  entities: readonly CandidateEntity[],
  record: unknown,
  labels?: readonly { id: string; name: string }[],
): { id: string; text: string }[];

export function formatAiRelationMentions(
  result: { entities: readonly CandidateEntity[]; relations: readonly { from: string; to: string; labelId: string }[] },
  record: unknown,
  labels?: readonly { id: string; name: string }[],
): { id: string; text: string }[];

export function formatAiCandidateLabel(
  candidate?: {
    schemaVersion?: string;
    labelId?: string;
    windows?: { labelId: string }[];
    entities?: { labelId: string }[];
    relations?: { labelId: string }[];
    result?: { from_name?: string; value?: Record<string, unknown> }[];
  } | null,
  parsedConfig?: ParsedLabelConfig,
  labels?: readonly { id: string; name: string }[],
): string;
