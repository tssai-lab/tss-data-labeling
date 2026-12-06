export type SourceField = {
  path: string;
  rawStart: number;
  rawEnd: number;
  segments: {
    rawStart: number;
    rawEnd: number;
    valueStart: number;
    valueEnd: number;
  }[];
};
export function sourceSelection(
  fields: SourceField[],
  start: number,
  end: number,
): { path: string; start: number; end: number };
export function sourceRanges(
  fields: SourceField[],
  entity: { path: string; start: number; end: number },
): { start: number; end: number }[];
