import { Button, Input, Space, Typography } from 'antd';

const maxLength = 12000;
const placeholders = new Set(['sample', 'labels', 'output_contract']);

export function validateAiPrompt(value: string): string {
  const prompt = value.trim();
  if (!prompt) return '请填写 AI 提示词，或复制标注说明。';
  if (prompt.length > maxLength) return `AI 提示词最多 ${maxLength} 个字符。`;
  if (Array.from(prompt.matchAll(/\{\{\s*([a-zA-Z_][a-zA-Z_0-9]*)\s*\}\}/g))
    .some((match) => !placeholders.has(match[1]))) return '仅支持 sample、labels 和 output_contract 占位符。';
  return '';
}

export default function AiPromptField({ value, instructions, disabled, error, onChange }: {
  value: string;
  instructions: string;
  disabled: boolean;
  error: string;
  onChange: (value: string) => void;
}) {
  return (
    <Space direction="vertical" style={{ display: 'flex', margin: '12px 0' }}>
      <Typography.Title level={5} style={{ margin: 0 }}>AI 提示词（必填）</Typography.Title>
      <Input.TextArea aria-label="AI 提示词" aria-required rows={6} value={value} disabled={disabled}
        status={!disabled && error ? 'error' : undefined}
        onChange={(event) => onChange(event.target.value)} />
      <Button disabled={disabled || !instructions.trim() || value === instructions} onClick={() => {
        if (!value.trim() || window.confirm('用标注说明替换已填写的 AI 提示词？')) onChange(instructions);
      }}>复制标注说明</Button>
      <Typography.Text type="secondary">
        可以填写完整的判断规则和返回要求。样本、标签和任务返回格式由平台带入。
      </Typography.Text>
      <Typography.Text type="secondary">
        如需指定它们在指令里的位置，可以使用 {'{{sample}}'}、{'{{labels}}'}、{'{{output_contract}}'}。
      </Typography.Text>
      {!disabled && error && <Typography.Text type="danger">{error}</Typography.Text>}
    </Space>
  );
}
