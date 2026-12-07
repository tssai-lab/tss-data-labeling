import { Button, Input, Typography } from 'antd';
import { annotationId } from '@/services/annotationId.mjs';
import ui from './workspaceUi.less';
type Label = { id: string; name: string };

export function LabelDefinitionEditor({
  labels,
  onChange,
  disabled,
  title = '标签定义',
  addLabel = '添加标签',
  createId = annotationId,
}: {
  labels: readonly Label[];
  onChange: (labels: Label[]) => void;
  disabled?: boolean;
  title?: string;
  addLabel?: string;
  createId?: () => string;
}) {
  return (
    <section>
      {title && <Typography.Title level={5}>{title}</Typography.Title>}
      <div className={ui.windowLabelGrid}>
        {labels.map((label, index) => (
          <div key={label.id} className={ui.windowLabelItem}>
            <Input
              aria-label={`${title || addLabel.replace(/^添加/, '')} ${index + 1}`}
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
          </div>
        ))}
      </div>
        <Button
          style={{ marginTop: 12 }}
          disabled={disabled}
          onClick={() =>
            onChange([...labels, { id: createId(), name: '' }])
          }
        >
          {addLabel}
        </Button>
    </section>
  );
}
