WITH ranked_reviews AS (
    SELECT ctid,
           row_number() OVER (
               PARTITION BY project_id, sample_id
               ORDER BY updated_at DESC, revision DESC, spec_version_id DESC
           ) AS position
    FROM sample_review
    WHERE status = 'ACCEPTED'
)
UPDATE sample_review review
SET status = 'NEEDS_REVISION',
    source_kind = NULL,
    submission_id = NULL,
    execution_id = NULL,
    result_id = NULL,
    revision = review.revision + 1,
    updated_at = CURRENT_TIMESTAMP
FROM ranked_reviews ranked
WHERE review.ctid = ranked.ctid
  AND ranked.position > 1;

CREATE UNIQUE INDEX uq_sample_review_one_accepted_per_sample
    ON sample_review(project_id, sample_id)
    WHERE status = 'ACCEPTED';
