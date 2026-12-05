-- 取消确认后恢复待核查，操作记录保留修改前后的状态和操作者姓名。
ALTER TABLE review_item DROP CONSTRAINT review_item_action_check;
ALTER TABLE review_item ADD CONSTRAINT review_item_action_check
    CHECK (action IN ('ACCEPT', 'MODIFY', 'REJECT', 'CORRECTION', 'PENDING'));
ALTER TABLE review_audit ADD COLUMN before_action TEXT;
ALTER TABLE review_audit ADD COLUMN after_action TEXT;
ALTER TABLE review_audit ADD COLUMN actor_name TEXT;
UPDATE review_audit r SET actor_name=a.display_name FROM actor a WHERE a.id=r.actor_id;
-- 新导入支持先解析为资源，用户确认选择后再生成图像样本。
ALTER TABLE import_batch ADD COLUMN preview_before_import BOOLEAN NOT NULL DEFAULT FALSE;
