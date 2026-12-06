export function sourceSelection(fields, start, end) {
  if (start >= end) throw new Error('先在原文中选择字段文本');
  for (const field of fields) {
    const segments = field.segments || [];
    const selected = segments.filter(
      (part) => part.rawEnd > start && part.rawStart < end,
    );
    if (!selected.length) continue;
    const boundary = (part, raw) => {
      if (raw === part.rawStart) return part.valueStart;
      if (raw === part.rawEnd) return part.valueEnd;
      if (part.rawEnd - part.rawStart === part.valueEnd - part.valueStart)
        return part.valueStart + raw - part.rawStart;
      throw new Error('请完整选中转义字符');
    };
    try {
      const from = boundary(selected[0], start),
        to = boundary(selected[selected.length - 1], end);
      if (
        start < selected[0].rawStart ||
        end > selected[selected.length - 1].rawEnd
      )
        continue;
      if (
        selected.some(
          (part, index) =>
            index &&
            (part.rawStart !== selected[index - 1].rawEnd ||
              part.valueStart !== selected[index - 1].valueEnd),
        )
      )
        continue;
      return { path: field.path, start: from, end: to };
    } catch {
      /* Another field may contain this selection. */
    }
  }
  throw new Error(
    '请选择同一字段内的连续文本，避开语法符号、跨节点或不完整转义',
  );
}

export function sourceRanges(fields, entity) {
  const field = fields.find((item) => item.path === entity.path);
  if (!field) return [];
  return (field.segments || [])
    .filter(
      (part) => part.valueEnd > entity.start && part.valueStart < entity.end,
    )
    .map((part) => {
      const straight =
        part.rawEnd - part.rawStart === part.valueEnd - part.valueStart;
      return {
        start: straight
          ? part.rawStart + Math.max(entity.start - part.valueStart, 0)
          : part.rawStart,
        end: straight
          ? part.rawEnd - Math.max(part.valueEnd - entity.end, 0)
          : part.rawEnd,
      };
    });
}
