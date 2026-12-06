ALTER TABLE ai_item_output
    ADD COLUMN processing_stage SMALLINT NOT NULL DEFAULT 0
        CHECK (processing_stage BETWEEN 0 AND 3);
