import { useState, type ReactNode } from 'react';
import { Dropdown } from 'antd';
import styles from './ProjectFlowNavigation.module.less';

type FlowItem = { key: string; label: ReactNode; menu?: { key: string; label: ReactNode }[] };

function FlowEntry({ item, active, onSelect }: { item: FlowItem; active: boolean; onSelect: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const button = <button type="button" className={styles.item}
    aria-current={active ? 'step' : undefined} aria-haspopup={item.menu ? 'menu' : undefined}
    aria-expanded={item.menu ? open : undefined}
    onKeyDown={(event) => {
      if (item.menu && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
        event.preventDefault(); setKeyboardOpen(true); setOpen(true);
      }
      if (event.key === 'Escape') setOpen(false);
    }}
    onClick={() => onSelect(item.key)}>{item.label}</button>;
  return item.menu ? <Dropdown placement="bottom" trigger={['hover', 'click']} open={open}
    autoFocus={keyboardOpen}
    onOpenChange={(value) => { setOpen(value); if (!value) setKeyboardOpen(false); }}
    menu={{ items: item.menu, onClick: ({ key }) => { setOpen(false); onSelect(key); } }}>{button}</Dropdown> : button;
}

/** Every entry uses one guarded selection path, including the active step. */
export default function ProjectFlowNavigation({ activeKey, items, className, onSelect }: {
  activeKey: string; items: FlowItem[]; className?: string; onSelect: (key: string) => void;
}) {
  return <nav className={`${styles.navigation} ${className || ''}`} aria-label="项目流程">
    {items.map((item) => <FlowEntry key={item.key} item={item} active={activeKey === item.key} onSelect={onSelect} />)}
  </nav>;
}
