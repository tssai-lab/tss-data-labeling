import { ArrowLeftOutlined, UnorderedListOutlined } from '@ant-design/icons';
import { Button, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import styles from './annotationWorkspace.less';

/** Shared task navigation and package actions for every annotation editor. */
export default function AssignmentToolbar({ navigation, status, disabled, sampleDisabled, readOnly, releaseDisabled, onBack, onSamples, onResetSample, onResetPackage, onRelease }: {
  navigation: ReactNode;
  status?: ReactNode;
  disabled?: boolean;
  sampleDisabled?: boolean;
  readOnly?: boolean;
  releaseDisabled?: boolean;
  onBack: () => void;
  onSamples: () => void;
  onResetSample: () => void;
  onResetPackage: () => void;
  onRelease: () => void;
}) {
  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarNavigation}>
        <Tooltip title="返回我的任务">
          <Button icon={<ArrowLeftOutlined />} aria-label="返回我的任务" disabled={disabled} onClick={onBack} />
        </Tooltip>
        <Tooltip title="任务包样本">
          <Button icon={<UnorderedListOutlined />} aria-label="任务包样本" disabled={disabled} onClick={onSamples} />
        </Tooltip>
        {navigation}
      </div>
      <div className={styles.toolbarActions}>
        {status}
        <Tooltip title="放弃当前样本的未保存修改，重新读取已保存结果">
          <Button disabled={disabled || sampleDisabled || readOnly} onClick={onResetSample}>重置当前样本</Button>
        </Tooltip>
        <Tooltip title="放弃未保存修改，重新读取整个任务包的已保存结果">
          <Button disabled={disabled || readOnly} onClick={onResetPackage}>重置整个包</Button>
        </Tooltip>
        <Button danger disabled={disabled || readOnly || releaseDisabled} onClick={onRelease}>释放任务包</Button>
      </div>
    </div>
  );
}
