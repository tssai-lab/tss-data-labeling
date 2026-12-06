package com.tss.labeling.health;

import com.tss.labeling.imports.RecordDataAdapter;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import java.util.Map;

/** Deployment readiness checks the database and the configured shipped source. */
@RestController
public class ReadinessController {
    private static final Logger log = LoggerFactory.getLogger(ReadinessController.class);
    private final JdbcTemplate db;
    private final RecordDataAdapter source;
    private final ObjectMapper json;
    public ReadinessController(JdbcTemplate db, RecordDataAdapter source, ObjectMapper json) {
        this.db = db; this.source = source; this.json = json;
    }

    @GetMapping("/api/labeling/v1/health/ready")
    public ResponseEntity<Map<String,String>> ready() {
        try {
            db.queryForObject("SELECT 1", Integer.class);
            // Query real application columns, so a successful response also
            // confirms V45 was applied with the application's database grants.
            db.queryForList("SELECT id FROM business_template LIMIT 0");
            db.queryForList("SELECT intent FROM result_selection LIMIT 0");
            db.queryForList("SELECT reference_json FROM result_selection_item LIMIT 0");
            db.queryForList("SELECT intent FROM publication_group LIMIT 0");
        } catch (RuntimeException failure) {
            log.error("就绪检查失败：数据库查询异常", failure);
            return ResponseEntity.status(503).body(Map.of("status", "DOWN"));
        }
        try {
            var fields = json.createObjectNode();
            fields.set("config", json.createObjectNode());
            source.operation("recordsConfig", fields);
            return ResponseEntity.ok(Map.of("status", "UP", "apiContract", "labeling-record-workbench-v1",
                    "databaseMigration", "45"));
        } catch (RuntimeException failure) {
            log.error("就绪检查失败：记录数据适配器异常", failure);
            return ResponseEntity.status(503).body(Map.of("status", "DOWN"));
        }
    }
}
