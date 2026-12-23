export type EnergyDataInput = {
  series?: { time?: unknown; value?: unknown };
  dailyKwh?: number | null;
  historySummary?: {
    status?: string; hourlyDays?: number; dailyDays?: number;
    hourlyP5?: number; hourlyP50?: number; hourlyP99?: number; dailyMedian?: number;
  };
};

export type EnergyDataIssue = {
  code: string;
  severity: 'error' | 'warning';
  message: string;
  detail: string;
};

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
export const energyHistoryCoverage = (value: unknown): string => value == null ? '未提供'
  : Number.isInteger(value) && finite(value) && value >= 0 && value <= 30 ? `${value}/30天` : '无效';

/** 结构损坏会阻止绘图；缺测、异常读数和参考不足保留原值，并说明影响的判定范围。 */
export function energyDataIssues(input: EnergyDataInput): EnergyDataIssue[] {
  const issues: EnergyDataIssue[] = [];
  const add = (code: string, severity: EnergyDataIssue['severity'], message: string, detail: string): void => {
    issues.push({ code, severity, message, detail });
  };
  const time = input.series?.time, values = input.series?.value;
  if (!Array.isArray(time) || !Array.isArray(values)) {
    add('SERIES_MISSING', 'error', '缺少时间轴或能耗数值列表，无法打开标注曲线。', '请检查原始数据并重新导入。');
    return issues;
  }
  if (time.length !== 24 || values.length !== 24) {
    add('POINT_COUNT_INVALID', 'error', `小时槽位数量错误：时间轴${time.length}个，数值${values.length}个，需要各24个。`,
      '无法按站点日边界标注，请检查重复或缺少的记录后重新导入；缺测应保留小时槽位并以null表示。');
    return issues;
  }
  if (time.some((value, index) => !finite(value) || !Number.isSafeInteger(value)
      || value !== time[0] + index * 3_600_000)) {
    add('TIME_AXIS_INVALID', 'error', '时间轴包含无效、重复、乱序或非连续小时的时间戳，无法可靠标注边界。', '请修正原始时间记录后重新导入。');
    return issues;
  }
  if (values.some((value) => value !== null && !finite(value))) {
    add('VALUE_INVALID', 'error', '能耗包含字符串、无穷值或其他无效数值，无法可靠展示曲线。', '请修正数值字段；缺测使用null，零能耗保留为0。');
    return issues;
  }
  const missing = values.flatMap((value, hour) => value === null ? [`${String(hour).padStart(2, '0')}:00`] : []);
  if (missing.length) {
    add('MISSING_READINGS', 'warning', `${missing.length}个小时缺测${missing.length === 24 ? '，无法判断当天负荷形态' : ''}。`,
      `缺测时点：${missing.slice(0, 8).join('、')}${missing.length > 8 ? '等' : ''}。缺测不能当作0或正常，历史比较及日小时对账可能无法完成；可核查并标注数据缺失。`);
  }
  const negative = values.filter((value) => finite(value) && value < 0).length;
  if (negative) add('NEGATIVE_READINGS', 'warning', `发现${negative}个小时的能耗为负值。`, '请核查计量口径，可标注疑似计量故障；不能直接按正常生产负荷解释。');
  if (!finite(input.dailyKwh)) {
    add('DAILY_TOTAL_MISSING', 'warning', '当日总能耗未提供或无效。', '低／高负荷和日值与小时合计对账缺少依据，请检查日表。');
  } else if (input.dailyKwh < 0) {
    add('NEGATIVE_DAILY_TOTAL', 'warning', '当日总能耗为负值。', '请核查日表计量口径，不用于常规高／低负荷比例判断。');
  } else if (values.every(finite)) {
    const sum = values.reduce((total: number, value: number) => total + value, 0);
    const deviation = Math.abs(input.dailyKwh - sum) / Math.max(Math.abs(input.dailyKwh), Math.abs(sum), 1e-12);
    if (deviation > .1) add('DAILY_HOURLY_MISMATCH', 'warning', `日值与小时合计偏差为${(deviation * 100).toFixed(1)}%，超过10%。`,
      `日值${input.dailyKwh} kWh，小时合计${Number(sum.toPrecision(7))} kWh。请核查统计口径或疑似计量故障。`);
  }
  const history = input.historySummary;
  if (history?.dailyDays !== 30 || history?.hourlyDays !== 30) {
    const affected = [history?.dailyDays !== 30 ? '低／高负荷' : '', history?.hourlyDays !== 30 ? '尖峰／跌落' : ''].filter(Boolean).join('、');
    add('HISTORY_INSUFFICIENT', 'warning', `前30天历史不足：日值${energyHistoryCoverage(history?.dailyDays)}，小时值${energyHistoryCoverage(history?.hourlyDays)}。`,
      `${affected}缺少完整历史依据，人工和AI均不能按完整30天规则确定这些标签；未发现异常也不能直接认定正常。当天可独立判定的缺测、零值或计量异常仍可核查。`);
  }
  if (history?.dailyDays === 30 && history.dailyMedian === 0) {
    add('ZERO_BASELINE', 'warning', '前30天日能耗中位数为0，高／低负荷比例参考不可用。',
      '这是零基线问题，人工和AI都需要明确零基线如何判断；请核查历史零值和业务含义，不强行标正常。');
  } else if (history?.dailyDays === 30 && (!finite(history.dailyMedian) || history.dailyMedian < 0)) {
    add('DAILY_BASELINE_INVALID', 'warning', '历史日值中位数未提供或无效。', '虽有30天日值覆盖，仍无法计算高／低负荷参考，请检查历史统计。');
  }
  if (history?.hourlyDays === 30 && (!finite(history.hourlyP5) || !finite(history.hourlyP99)
      || history.hourlyP5 < 0 || history.hourlyP99 < history.hourlyP5)) {
    add('HOURLY_BASELINE_INVALID', 'warning', '历史小时P5／P99未提供或无效。', '无法计算尖峰／跌落参考，请检查历史统计。');
  }
  return issues;
}
