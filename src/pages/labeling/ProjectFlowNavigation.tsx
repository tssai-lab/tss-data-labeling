import type { ReactNode } from 'react';
import styles from './ProjectFlowNavigation.module.less';

/** 项目步骤仅作导航，不需要页签组件的动态尺寸测量。 */
export default function ProjectFlowNavigation({ activeKey, items, className, onChange, onTabClick }: {
  activeKey: string;
  items: { key: string; label: ReactNode }[];
  className?: string;
  onChange: (key: string) => void;
  onTabClick?: (key: string) => void;
}) {
  return <nav className={`${styles.navigation} ${className || ''}`} aria-label="项目流程">
    {items.map((item) => <button key={item.key} type="button" className={styles.item}
      aria-current={activeKey === item.key ? 'step' : undefined}
      onClick={() => {
        onTabClick?.(item.key);
        if (activeKey !== item.key) onChange(item.key);
      }}>{item.label}</button>)}
  </nav>;
}
