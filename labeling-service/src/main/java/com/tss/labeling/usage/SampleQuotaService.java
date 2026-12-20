package com.tss.labeling.usage;

import com.tss.labeling.identity.ActorService.ActorContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static com.tss.labeling.common.WorkflowStore.error;

@Service
public class SampleQuotaService {
    public static final List<String> CATEGORIES = List.of("IMAGE", "TIME_SERIES", "STRUCTURED", "SEMI_STRUCTURED");
    private final JdbcTemplate db;

    public SampleQuotaService(JdbcTemplate db) {
        this.db = db;
    }

    private static String category(String taskType) {
        return switch (taskType) {
            case "IMAGE_CLASSIFICATION", "IMAGE_MULTILABEL", "COMPUTER_VISION" -> "IMAGE";
            case "TIME_SERIES", "TIMESERIES_ANNOTATION" -> "TIME_SERIES";
            case "STRUCTURED" -> "STRUCTURED";
            case "SEMI_STRUCTURED" -> "SEMI_STRUCTURED";
            default -> null;
        };
    }

    private static String categoryName(String category) {
        return switch (category) {
            case "IMAGE" -> "图像";
            case "TIME_SERIES" -> "时序";
            case "STRUCTURED" -> "结构化";
            case "SEMI_STRUCTURED" -> "半结构化";
            default -> "未知类别";
        };
    }

    private void lockAccount(UUID actor) {
        // 配置与扣减共用账号级事务锁，覆盖跨项目并发和首次启用额度的竞态。
        db.query("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))",
                result -> { return null; }, "labeling:sample-quota:" + actor);
    }

    @Transactional(readOnly = true)
    public List<QuotaView> list(UUID actor) {
        var rows = db.query("SELECT category,limit_samples,used_samples FROM actor_sample_quota WHERE actor_id=?",
                (rs, index) -> new QuotaView(rs.getString("category"), rs.getLong("limit_samples"),
                        rs.getLong("used_samples"), rs.getLong("limit_samples") - rs.getLong("used_samples")), actor);
        return rows.stream().sorted(java.util.Comparator.comparingInt(row -> CATEGORIES.indexOf(row.category()))).toList();
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void consume(UUID project, int createdSamples) {
        if (createdSamples < 0) throw new IllegalArgumentException("新增样本数不能为负数");
        if (createdSamples == 0) return;
        var owner = db.queryForMap("SELECT owner_actor_id,task_type FROM project WHERE id=?", project);
        UUID actor = (UUID) owner.get("owner_actor_id");
        lockAccount(actor);
        var quotas = list(actor);
        if (quotas.isEmpty()) return;
        String category = category((String) owner.get("task_type"));
        var quota = quotas.stream().filter(row -> row.category().equals(category)).findFirst()
                .orElseThrow(() -> error(422, "SAMPLE_CATEGORY_NOT_ALLOWED", "该账号没有此标注大类的样本额度"));
        if (createdSamples > quota.remainingSamples()) {
            throw error(422, "SAMPLE_QUOTA_EXCEEDED", categoryName(category) + "样本额度不足：总额度 "
                    + quota.limitSamples() + " 条，已使用 " + quota.usedSamples() + " 条，剩余 "
                    + quota.remainingSamples() + " 条，本次新增 " + createdSamples + " 条。请减少选择数量或联系管理员");
        }
        db.update("UPDATE actor_sample_quota SET used_samples=used_samples+?,updated_at=CURRENT_TIMESTAMP WHERE actor_id=? AND category=?",
                createdSamples, actor, category);
    }

    @Transactional
    public List<QuotaView> configure(ActorContext caller, UUID target, Map<String, Long> limits, String reason) {
        boolean admin = Boolean.TRUE.equals(db.queryForObject("""
                SELECT EXISTS(SELECT 1 FROM actor a JOIN actor_role_grant g ON g.actor_id=a.id
                WHERE a.id=? AND a.status='ENABLED' AND g.role_code='LABELING_ADMIN')
                """, Boolean.class, caller.actorId()));
        if (!admin) throw error(403, "FORBIDDEN", "仅标注管理员可以配置样本额度");
        if (limits == null || !limits.keySet().equals(java.util.Set.copyOf(CATEGORIES))
                || limits.values().stream().anyMatch(value -> value == null || value < 0 || value > 1000000000L)
                || reason == null || reason.isBlank() || reason.length() > 500) {
            throw error(422, "INVALID_SAMPLE_QUOTA", "请填写四个大类的非负整数额度和不超过 500 字的配置原因");
        }
        lockAccount(target);
        if (!Boolean.TRUE.equals(db.queryForObject("SELECT EXISTS(SELECT 1 FROM actor WHERE id=? AND kind='HUMAN')", Boolean.class, target)))
            throw error(404, "RESOURCE_NOT_FOUND", "标注账号不存在，请先登录标注平台");
        var existing = list(target);
        for (String category : CATEGORIES) {
            var previous = existing.stream().filter(row -> row.category().equals(category)).findFirst().orElse(null);
            // 首次配置包含账号各项目现存的样本；后续调整只改上限，不重置累计用量。
            long used = previous != null ? previous.usedSamples() : db.queryForObject("""
                    SELECT count(*) FROM sample s JOIN project p ON p.id=s.project_id WHERE p.owner_actor_id=?
                    AND CASE WHEN p.task_type IN ('IMAGE_CLASSIFICATION','IMAGE_MULTILABEL','COMPUTER_VISION') THEN 'IMAGE'
                             WHEN p.task_type IN ('TIME_SERIES','TIMESERIES_ANNOTATION') THEN 'TIME_SERIES'
                             ELSE p.task_type END = ?
                    """, Long.class, target, category);
            long limit = limits.get(category);
            if (limit < used) throw error(409, "SAMPLE_QUOTA_BELOW_USAGE", categoryName(category) + "额度不能低于已使用的 " + used + " 条");
            db.update("""
                    INSERT INTO actor_sample_quota(actor_id,category,limit_samples,used_samples) VALUES (?,?,?,?)
                    ON CONFLICT(actor_id,category) DO UPDATE SET limit_samples=EXCLUDED.limit_samples,updated_at=CURRENT_TIMESTAMP
                    """, target, category, limit, used);
            db.update("""
                    INSERT INTO sample_quota_audit(id,actor_id,category,old_limit,new_limit,used_samples,changed_by,reason)
                    VALUES (?,?,?,?,?,?,?,?)
                    """, UUID.randomUUID(), target, category, previous == null ? null : previous.limitSamples(), limit, used,
                    caller.actorId(), reason.trim());
        }
        return list(target);
    }

    public record QuotaView(String category, long limitSamples, long usedSamples, long remainingSamples) {}
}
