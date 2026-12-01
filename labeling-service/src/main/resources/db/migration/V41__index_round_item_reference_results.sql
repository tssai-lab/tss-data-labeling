CREATE INDEX IF NOT EXISTS ix_round_item_reference_result
    ON round_item(reference_result_id, sample_id)
    WHERE reference_result_id IS NOT NULL;
