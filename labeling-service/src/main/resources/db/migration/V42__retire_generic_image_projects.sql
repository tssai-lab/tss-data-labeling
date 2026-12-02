-- 旧通用图像任务不再提供编辑契约，从项目列表中移除，关联记录留在数据库中供备份核对。
UPDATE project
SET deleted_at = CURRENT_TIMESTAMP,
    status = 'ARCHIVED',
    updated_at = CURRENT_TIMESTAMP
WHERE task_type = 'COMPUTER_VISION' AND deleted_at IS NULL;
