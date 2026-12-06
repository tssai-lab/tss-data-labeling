import { Popover, Space, Table, Tag, Typography } from 'antd';
export default function PackageDistribution({
  counts,
  people,
}: {
  counts: readonly number[];
  people: number;
}) {
  const detail = (
    <Table
      size="small"
      rowKey="index"
      style={{ width: 340, maxWidth: '80vw' }}
      pagination={{ pageSize: 10, showSizeChanger: false }}
      dataSource={counts.map((count, index) => ({
        index: index + 1,
        count,
        people,
      }))}
      columns={[
        {
          title: '任务包',
          dataIndex: 'index',
          render: (index: number) => `第 ${index} 包`,
        },
        { title: '样本数', dataIndex: 'count' },
        { title: '标注人数', dataIndex: 'people' },
      ]}
    />
  );
  return (
    <div>
      <Typography.Text type="secondary">
        共 {counts.length} 个任务包
      </Typography.Text>
      <Space wrap style={{ display: 'flex', marginTop: 8 }}>
        {counts
          .map((count, ordinal) => ({ count, number: ordinal + 1 }))
          .slice(0, 5)
          .map(({ count, number }) => (
            <Popover
              key={number}
              destroyOnHidden
              title="任务包分配"
              content={detail}
              trigger={['hover', 'focus', 'click']}
            >
              <Tag
                tabIndex={0}
                aria-label={`第 ${number} 包，${count} 个样本，${people} 人标注`}
              >
                第 {number} 包 · {count} 个样本
              </Tag>
            </Popover>
          ))}
        {counts.length > 5 && (
          <Popover
            destroyOnHidden
            title="全部任务包分配"
            content={detail}
            trigger={['hover', 'focus', 'click']}
          >
            <button
              type="button"
              aria-label={`查看其余 ${counts.length - 5} 个任务包分配`}
              style={{
                border: '1px solid #dce4ed',
                borderRadius: 4,
                background: 'white',
                cursor: 'pointer',
                padding: '0 8px',
              }}
            >
              …
            </button>
          </Popover>
        )}
      </Space>
    </div>
  );
}
