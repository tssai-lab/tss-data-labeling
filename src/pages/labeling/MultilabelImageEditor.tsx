import { Checkbox, Space } from 'antd';
import ImageCanvas from './ImageCanvas';
import styles from './annotationWorkspace.less';

type Label = { id: string; name: string };

export default function MultilabelImageEditor({ imageUrl, labels, value, onChange, disabled = false }: {
  imageUrl: string;
  labels: ReadonlyArray<Label>;
  value: string[];
  onChange?: (labelIds: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <div className={styles.classificationLayout}>
      <ImageCanvas imageUrl={imageUrl} />
      <div className={styles.classificationLabels}>
        <strong>分类标签（可多选）</strong>
        <Checkbox.Group value={value} onChange={(ids) => onChange?.(ids.map(String))} disabled={disabled || !onChange}>
          <Space direction="vertical">
            {labels.map((label) => <Checkbox key={label.id} value={label.id}>{label.name}</Checkbox>)}
          </Space>
        </Checkbox.Group>
      </div>
    </div>
  );
}
