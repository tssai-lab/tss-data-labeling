-- 能耗时序第一版使用独立契约，旧结果不转换成新格式。
INSERT INTO business_template(id, name, task_type, template_id, template_version, configuration)
SELECT 'ea77bf0f-d4b8-483b-8590-8fa1d9a12110', '站点日能耗标注（全天与异常小时）',
       'TIME_SERIES', 'energy-time-series', '1.0.0',
       configuration || '{"energyRules":{"lowDailyPercent":50,"highDailyPercent":150,"spikePercent":150,"dropPercent":50}}'::jsonb
FROM business_template WHERE id = '58f54a1e-6ab9-314f-5aaa-7516b44dc1fa'
ON CONFLICT(id) DO NOTHING;

-- 停用所有旧时序业务模板，避免已删除的插件继续出现在配置中。
UPDATE business_template SET enabled=false, revision=revision+1, updated_at=CURRENT_TIMESTAMP
WHERE task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION') AND template_id <> 'energy-time-series' AND enabled;

-- 旧项目仅软删除并退出使用，保留源样本、草稿、提交、审核及成果原始记录。
UPDATE project SET status='ARCHIVED', deleted_at=CURRENT_TIMESTAMP, revision=revision+1, updated_at=CURRENT_TIMESTAMP
WHERE task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION') AND template_id <> 'energy-time-series' AND deleted_at IS NULL;

-- 撤销尚在运行的旧任务，代次递增使旧工作进程的迟到写入失效。
UPDATE assignment a SET status='REVOKED', ended_at=CURRENT_TIMESTAMP,
    release_reason='旧时序标注方式已停用，请新建能耗时序第一版项目', revision=a.revision+1
FROM publication_round r JOIN project p ON p.id=r.project_id
WHERE a.round_id=r.id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION')
  AND p.template_id <> 'energy-time-series' AND a.status IN ('CLAIMED','IN_PROGRESS');
UPDATE ai_item_output o SET status='CANCELLED'
FROM ai_execution e JOIN project p ON p.id=e.project_id
WHERE o.execution_id=e.id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION')
  AND p.template_id <> 'energy-time-series' AND e.status IN ('QUEUED','RUNNING') AND o.status='PENDING';
UPDATE ai_execution e SET status='CANCELLED', generation=e.generation+1, revision=e.revision+1,
    lease_owner=NULL, lease_until=NULL, ended_at=CURRENT_TIMESTAMP, pending_count=0,
    success_count=(SELECT count(*) FROM ai_item_output WHERE execution_id=e.id AND status='SUCCEEDED'),
    failed_count=(SELECT count(*) FROM ai_item_output WHERE execution_id=e.id AND status='FAILED'),
    cancelled_count=(SELECT count(*) FROM ai_item_output WHERE execution_id=e.id AND status='CANCELLED')
FROM project p WHERE p.id=e.project_id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION')
  AND p.template_id <> 'energy-time-series' AND e.status IN ('QUEUED','RUNNING');
UPDATE publication_round r SET status='CANCELLED', revision=r.revision+1
FROM project p WHERE p.id=r.project_id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION')
  AND p.template_id <> 'energy-time-series' AND r.status='OPEN';
UPDATE task_package t SET status='CLOSED'
FROM package_plan plan JOIN project p ON p.id=plan.project_id
WHERE t.plan_id=plan.id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION')
  AND p.template_id <> 'energy-time-series' AND t.status <> 'CLOSED';
DELETE FROM sample_work_claim c USING project p
WHERE p.id=c.project_id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION') AND p.template_id <> 'energy-time-series';
UPDATE import_batch b SET status='FAILED', error_code='TEMPLATE_RETIRED', updated_at=CURRENT_TIMESTAMP
FROM project p WHERE p.id=b.project_id AND p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION')
  AND p.template_id <> 'energy-time-series' AND b.status IN ('UPLOADING','PROCESSING');
