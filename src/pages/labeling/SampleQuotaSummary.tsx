import { Alert, Button, Card, Progress, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { describeLabelingError } from '@/services/labeling';
import { getSampleQuotas, type SampleQuota } from '@/services/labelingSampleQuotas';

const names: Record<SampleQuota['category'], string> = {
  IMAGE: '图像', TIME_SERIES: '时序', STRUCTURED: '结构化', SEMI_STRUCTURED: '半结构化',
};

export default function SampleQuotaSummary({ revision }: { revision: number }) {
  const [quotas, setQuotas] = useState<SampleQuota[]>([]);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    getSampleQuotas(controller.signal).then((rows) => {
      if (!controller.signal.aborted) setQuotas(rows);
    }).catch((cause: unknown) => {
      if (controller.signal.aborted) return;
      // 前后端可分批部署，旧版服务没有额度查询接口时保持原页面行为。
      if ((cause as { status?: number })?.status === 404) setQuotas([]);
      else setError(describeLabelingError(cause));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [revision, refresh]);
  if (!quotas.length && !error) return null;
  return <Card size="small" title="样本额度" extra={
    <Button size="small" loading={loading} onClick={() => setRefresh((value) => value + 1)}>刷新额度</Button>
  }>
    {error && <Alert type="warning" showIcon message="暂时无法查询样本额度" description={error} />}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 24 }}>
      {quotas.map((quota) => <div key={quota.category}>
        <Typography.Text strong>{names[quota.category]}</Typography.Text>
        <div><Typography.Text type={quota.remainingSamples === 0 ? 'danger' : undefined}>
          剩余 {quota.remainingSamples.toLocaleString()} 条
        </Typography.Text></div>
        <Progress percent={quota.limitSamples ? Math.round(100 * quota.usedSamples / quota.limitSamples) : 100}
          status={quota.remainingSamples === 0 ? 'exception' : 'normal'} showInfo={false} />
        <Typography.Text type="secondary">已用 {quota.usedSamples.toLocaleString()} / {quota.limitSamples.toLocaleString()} 条</Typography.Text>
      </div>)}
    </div>
    <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
      按账号累计生成的样本数计量，多个项目共用。草稿、重标和重复导出不重复扣额度，删除样本不返还额度。
    </Typography.Paragraph>
  </Card>;
}
