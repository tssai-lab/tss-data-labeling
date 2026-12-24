CREATE INDEX ix_result_selection_rework_candidate
    ON result_selection_item (sample_id, (reference_json->>'id'))
    WHERE reference_json->>'kind'='RESULT_CANDIDATE';
