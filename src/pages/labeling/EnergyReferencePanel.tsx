import { Alert, Descriptions, Typography } from 'antd';
import { energyDataIssues, energyHistoryCoverage, type EnergyDataInput } from './energyDataIssues';

export type EnergyRules = {
  lowDailyPercent: number;
  highDailyPercent: number;
  spikePercent: number;
  dropPercent: number;
};

export const defaultEnergyRules: EnergyRules = {
  lowDailyPercent: 50, highDailyPercent: 150, spikePercent: 150, dropPercent: 50,
};

type EnergyInput = EnergyDataInput & {
  enterpriseKey?: string;
  stationLevel?: string;
};

export default function EnergyReferencePanel({ input, rules = defaultEnergyRules }: {
  input: EnergyInput;
  rules?: EnergyRules;
}) {
  const history = input.historySummary;
  const number = (value: number | null | undefined): string =>
    typeof value === 'number' && Number.isFinite(value) ? `${Number(value.toPrecision(7))} kWh` : '未提供';
  const dailyReady = history?.dailyDays === 30 && typeof history.dailyMedian === 'number' && Number.isFinite(history.dailyMedian) && history.dailyMedian > 0;
  const hourlyReady = history?.hourlyDays === 30 && typeof history.hourlyP5 === 'number' && Number.isFinite(history.hourlyP5)
    && typeof history.hourlyP99 === 'number' && Number.isFinite(history.hourlyP99) && history.hourlyP5 >= 0 && history.hourlyP99 >= history.hourlyP5;
  const issues = energyDataIssues(input);
  const threshold = (base: number | undefined, percent: number): string =>
    typeof base === 'number' ? number(base * percent / 100) : '依据不足';
  return <section aria-label="能耗判定参考" style={{ marginBottom: 16 }}>
    <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }} items={[
      { key: 'daily', label: '当日总能耗', children: number(input.dailyKwh) },
      { key: 'enterprise', label: '所属企业', children: input.enterpriseKey || '未提供' },
      { key: 'level', label: '站点层级', children: input.stationLevel === 'enterprise' ? '企业总表' : input.stationLevel === 'device' ? '设备／回路' : '未提供' },
      { key: 'history', label: '前30天历史覆盖', children: `日值 ${energyHistoryCoverage(history?.dailyDays)}，小时值 ${energyHistoryCoverage(history?.hourlyDays)}` },
      { key: 'median', label: '历史日值中位数', children: number(history?.dailyMedian) },
      { key: 'p99', label: '历史小时P99／P5', children: `${number(history?.hourlyP99)} ／ ${number(history?.hourlyP5)}` },
      { key: 'low', label: `低负荷参考（${rules.lowDailyPercent}%）`, children: dailyReady ? `当日总量 < ${threshold(history?.dailyMedian, rules.lowDailyPercent)}` : '日值基线不足或为0' },
      { key: 'high', label: `高负荷参考（${rules.highDailyPercent}%）`, children: dailyReady ? `当日总量 > ${threshold(history?.dailyMedian, rules.highDailyPercent)}` : '日值基线不足或为0' },
      { key: 'spike', label: `尖峰参考（${rules.spikePercent}%）`, children: hourlyReady ? `小时值 > ${threshold(history?.hourlyP99, rules.spikePercent)}` : '小时基线不足' },
      { key: 'dip', label: `跌落参考（${rules.dropPercent}%）`, children: hourlyReady ? `06—22时小时值 < ${threshold(history?.hourlyP5, rules.dropPercent)}` : '小时基线不足' },
    ]} />
    {issues.map((issue) => <Alert key={issue.code} type={issue.severity} showIcon message={issue.message}
      description={issue.detail} style={{ marginTop: 8 }} />)}
    <Typography.Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
      比例来自数据包建议稿，仅供参考。全天为0、06—22时连续至少6小时为0、负值、连续超过12小时恒定非零、日值与小时合计偏差超过10%均应核查；班次和节假日需实际业务依据。企业总表与设备表不可直接相加。
    </Typography.Paragraph>
  </section>;
}
