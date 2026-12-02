-- 旧时序结果与新窗口结果结构不兼容：保留旧绑定和结果，锁定历史项目为只读。
UPDATE project
SET status = 'ARCHIVED',
    updated_at = CURRENT_TIMESTAMP
WHERE template_id IN ('time-series', 'energy-station-day')
  AND deleted_at IS NULL
  AND status <> 'ARCHIVED';
