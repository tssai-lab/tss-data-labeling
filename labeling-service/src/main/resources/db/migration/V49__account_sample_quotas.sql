-- 仅为显式配置的账号限制生成样本数；没有配置的账号沿用原行为。
CREATE TABLE actor_sample_quota (
    actor_id UUID NOT NULL REFERENCES actor(id),
    category VARCHAR(32) NOT NULL CHECK (category IN ('IMAGE', 'TIME_SERIES', 'STRUCTURED', 'SEMI_STRUCTURED')),
    limit_samples BIGINT NOT NULL CHECK (limit_samples BETWEEN 0 AND 1000000000),
    used_samples BIGINT NOT NULL DEFAULT 0 CHECK (used_samples >= 0 AND used_samples <= limit_samples),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (actor_id, category)
);

CREATE TABLE sample_quota_audit (
    id UUID PRIMARY KEY,
    actor_id UUID NOT NULL REFERENCES actor(id),
    category VARCHAR(32) NOT NULL,
    old_limit BIGINT,
    new_limit BIGINT NOT NULL,
    used_samples BIGINT NOT NULL,
    changed_by UUID NOT NULL REFERENCES actor(id),
    reason VARCHAR(500) NOT NULL CHECK (length(btrim(reason)) > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 用量和样本在同一事务提交；删除样本、归档项目均不返还累计额度。
GRANT SELECT, INSERT, UPDATE ON actor_sample_quota TO tss_labeling_app;
GRANT SELECT, INSERT ON sample_quota_audit TO tss_labeling_app;
