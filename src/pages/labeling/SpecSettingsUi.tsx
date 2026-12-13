import { InfoCircleOutlined } from '@ant-design/icons';
import { Button, Checkbox, Tooltip } from 'antd';
import type { ReactNode } from 'react';
import ui from './workspaceUi.less';

export const specificationVersionNote = '保存后会生成新的规范版本，已发布任务继续使用原版本。';
const emptyResultNote = '默认关闭；开启后，可不添加标注而明确标记完成。保存草稿不计为完成，已发布任务继续使用发布时的规则。';

export function HelpHint({ text, label = '查看说明' }: { text: string; label?: string }) {
  return <Tooltip title={text} trigger={['hover', 'focus', 'click']}><span tabIndex={0} role="img" aria-label={`${label}：${text}`} className={ui.helpHint}><InfoCircleOutlined /></span></Tooltip>;
}

export function DisabledAction({ reason, children }: { reason?: string; children: ReactNode }) {
  return reason ? <Tooltip title={reason} trigger={['hover', 'focus', 'click']}><span tabIndex={0} aria-label={reason} className={ui.disabledAction}>{children}</span></Tooltip> : <>{children}</>;
}

export function InlineHeading({ title, description, hover = false }: { title: ReactNode; description?: string; hover?: boolean }) {
  return <div className={ui.inlineSettingHeading}>
    <strong>{title}</strong>
    {description && (hover ? <HelpHint text={description} /> : <span>{description}</span>)}
  </div>;
}

export function CompletionRule({ checked, disabled, onChange }: { checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void }) {
  return <div className={ui.completionRule}>
    <Checkbox checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)}>允许提交无标注结果</Checkbox>
    <HelpHint text={emptyResultNote} label="无标注结果规则" />
  </div>;
}

export function SpecSaveButton({ locked, valid, unchanged, saving, onSave, validationMessage }: {
  locked?: boolean; valid: boolean; unchanged: boolean; saving: boolean; onSave: () => void; validationMessage?: string;
}) {
  const disabled = !!locked || !valid || unchanged || saving;
  const reason = locked ? '当前项目只读，不能修改标注规范。' : saving ? '正在保存标注规范。'
    : !valid ? (validationMessage || '请补全标签，并确保标签名称有效且不重复。')
    : unchanged ? '配置内容未变化，无需保存新版本。' : specificationVersionNote;
  return <Tooltip title={reason} trigger={['hover', 'focus', 'click']}>
    <span className={ui.specSaveControl} tabIndex={disabled ? 0 : undefined} aria-label={disabled ? reason : undefined}>
      <Button type="primary" disabled={disabled} loading={saving} onClick={onSave}>保存为新规范版本</Button>
    </span>
  </Tooltip>;
}

export function SpecSection({ children }: { children: ReactNode }) {
  return <section className={ui.specSectionFrame}>{children}</section>;
}
