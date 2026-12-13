import type { ReactNode } from 'react';
import ui from './workspaceUi.less';

/** A top-level labeling section, with its description beside the title. */
export default function SectionPageHeader({ section, title, description, actions }: {
  section: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className={ui.sectionPageHeader}>
      <nav className={ui.sectionBreadcrumb} aria-label="面包屑"><span aria-current="page">{section}</span></nav>
      <div className={ui.sectionHeadingRow}>
        <div className={ui.sectionHeadingCopy}>
          <h1>{title}</h1>
          {description != null && <p>{description}</p>}
        </div>
        {actions && <div className={ui.sectionHeadingActions}>{actions}</div>}
      </div>
    </header>
  );
}
