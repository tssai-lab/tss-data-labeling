import { Radio, Space } from 'antd';
import ImageCanvas from './ImageCanvas';
import styles from './annotationWorkspace.less';

type Label = { id: string; name: string };

export default function ClassificationImageEditor({
  imageUrl,
  labels,
  value,
  onChange,
  disabled = false,
}: {
  imageUrl: string;
  labels: ReadonlyArray<Label>;
  value: string;
  onChange?: (labelId: string) => void;
  disabled?: boolean;
}) {
  return (
    <div className={styles.classificationLayout}>
      <ImageCanvas imageUrl={imageUrl} />
      <div className={styles.classificationLabels}>
        <strong>分类标签</strong>
        <Radio.Group value={value || undefined} onChange={(event) => onChange?.(event.target.value)} disabled={disabled || !onChange}>
          <Space direction="vertical">
            {labels.map((label) => <Radio key={label.id} value={label.id}>{label.name}</Radio>)}
          </Space>
        </Radio.Group>
      </div>
    </div>
  );
}
