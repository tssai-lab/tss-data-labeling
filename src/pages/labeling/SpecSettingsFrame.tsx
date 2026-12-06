import { Card } from 'antd';
import type { ReactNode } from 'react';
export { default as BusinessPresetPicker } from './BusinessTemplatePicker';
export type { BusinessPreset } from '@/services/businessTemplates';
export function SpecSettingsFrame({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card title="标注规范" className={className}>
      {children}
    </Card>
  );
}
