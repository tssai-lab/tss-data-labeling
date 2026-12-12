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
  const lastLabelEmpty = labels.length > 0 && !labels[labels.length - 1].name.trim();
  const names = labels.map((label) => label.name.trim());
  const duplicateNames = new Set(names.filter((name, index) => name && names.indexOf(name) !== index));
  return (
    <section>
      {title && <Typography.Title level={5}>{title}</Typography.Title>}
      <div className={ui.windowLabelGrid}>
        {labels.map((label, index) => (
          <div key={label.id} className={ui.windowLabelItem}>
            <Input
              aria-label={`${title || addLabel.replace(/^添加/, '')} ${index + 1}`}
              value={label.name}
              status={duplicateNames.has(label.name.trim()) ? 'error' : undefined}
              aria-invalid={duplicateNames.has(label.name.trim()) || undefined}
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
      {duplicateNames.size > 0 && (
        <Typography.Text type="danger" role="alert">
          名称不能重复：{Array.from(duplicateNames).join('、')}。请修改后再添加或保存。
        </Typography.Text>
      )}
        <Button
          style={{ marginTop: 12 }}
          disabled={disabled || lastLabelEmpty || duplicateNames.size > 0}
          title={lastLabelEmpty ? '请先填写最后一个标签的名称' : duplicateNames.size > 0 ? '请先修改重复名称' : undefined}
          onClick={() =>
            onChange([...labels, { id: createId(), name: '' }])
          }
        >
          {addLabel}
        </Button>
    </section>
  );
}
