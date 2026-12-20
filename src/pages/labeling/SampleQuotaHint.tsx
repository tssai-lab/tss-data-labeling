import { Typography } from 'antd';
import { useEffect, useState } from 'react';
import { getSampleQuotas, type SampleQuota } from '@/services/labelingSampleQuotas';

const names: Record<SampleQuota['category'], string> = {
  IMAGE: '图像', TIME_SERIES: '时序', STRUCTURED: '结构化', SEMI_STRUCTURED: '半结构化',
};

const categories: Record<string, SampleQuota['category']> = {
  IMAGE_CLASSIFICATION: 'IMAGE', IMAGE_MULTILABEL: 'IMAGE', COMPUTER_VISION: 'IMAGE',
  TIME_SERIES: 'TIME_SERIES', TIMESERIES_ANNOTATION: 'TIME_SERIES',
  STRUCTURED: 'STRUCTURED', SEMI_STRUCTURED: 'SEMI_STRUCTURED',
};

type QuotaState = { context: string; quota?: SampleQuota; error?: boolean };

export default function SampleQuotaHint({ taskType, revision }: { taskType: string; revision: number }) {
  const category = categories[taskType];
  const context = `${taskType}:${revision}`;
  const [state, setState] = useState<QuotaState>();
  useEffect(() => {
    if (!category) return;
    const controller = new AbortController();
    getSampleQuotas(controller.signal).then((rows) => {
      if (!controller.signal.aborted) setState({ context, quota: rows.find((row) => row.category === category) });
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      // 前后端可分批部署，旧版服务没有额度查询接口时保持原页面行为。
      setState({ context, error: (cause as { status?: number })?.status !== 404 });
    });
    return () => controller.abort();
  }, [category, context]);
  if (!category || state?.context !== context || (!state.quota && !state.error)) return null;
  const quota = state.quota;
  return <Typography.Text type="secondary" style={{ display: 'block', fontSize: 12, marginBottom: 12 }}>
    {quota
      ? `本账号${names[category]}类共 ${quota.limitSamples.toLocaleString()} 条额度，剩余 ${quota.remainingSamples.toLocaleString()} 条，同类项目共用。`
      : '当前类别的剩余额度暂时无法读取，请重新打开导入窗口重试。'}
  </Typography.Text>;
}
