import { Button, Input, Space, Typography } from 'antd';
import { annotationId } from '@/services/annotationId.mjs';
type Label = { id: string; name: string };

export function LabelDefinitionEditor({
  labels,
  onChange,
  disabled,
  title = '标签定义',
}: {
  labels: readonly Label[];
  onChange: (labels: Label[]) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <section>
      <Typography.Title level={5}>{title}</Typography.Title>
      <Space direction="vertical" style={{ width: '100%' }}>
        {labels.map((label, index) => (
          <Space key={label.id} wrap>
            <Input
              aria-label={`${title} ${index + 1}`}
              value={label.name}
              disabled={disabled}
              onChange={(event) =>
                onChange(
                  labels.map((item) =>
                    item.id === label.id
                      ? { ...item, name: event.target.value }
                      : item,
                  ),
                )
              }
            />
            <Button
              disabled={disabled}
              onClick={() =>
                onChange(labels.filter((item) => item.id !== label.id))
              }
            >
              删除
            </Button>
          </Space>
        ))}
        <Button
          disabled={disabled}
          onClick={() =>
            onChange([...labels, { id: annotationId(), name: '' }])
          }
        >
          添加标签
        </Button>
      </Space>
    </section>
  );
}
