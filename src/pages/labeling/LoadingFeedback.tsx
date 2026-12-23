import { Alert, Space, Spin, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';

export default function LoadingFeedback({
  title,
  children,
}: {
  title: string;
  children?: ReactNode;
}) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = elapsedSeconds < 60
    ? `${elapsedSeconds} 秒`
    : `${Math.floor(elapsedSeconds / 60)} 分 ${elapsedSeconds % 60} 秒`;

  return (
    <Alert
      type="info"
      showIcon
      icon={<Spin size="small" />}
      message={<span role="status">{title}</span>}
      description={
        <Space direction="vertical" size={4}>
          {children}
          <Typography.Text type="secondary">本次已等待 {elapsed}</Typography.Text>
          {elapsedSeconds >= 30 && (
            <Typography.Text type="secondary">
              等待时间较长，较大的数据集可能需要更多时间；如有错误，页面会显示具体原因。
            </Typography.Text>
          )}
        </Space>
      }
    />
  );
}
