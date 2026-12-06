package com.tss.labeling.ai;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tss.labeling.common.WorkflowStore;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class OnlineModelConnectionsTest {
    @Test
    void nativeProjectsPreferRegisteredPluginCapabilityOverConfiguredWorker() {
        var db = mock(JdbcTemplate.class);
        var manager = new OnlineModelConnections(new WorkflowStore(db, new ObjectMapper()),
                mock(OnlineModelCredentials.class));
        UUID connection = UUID.randomUUID();
        UUID image = UUID.randomUUID();
        UUID legacy = UUID.randomUUID();
        ReflectionTestUtils.setField(manager, "imageWorker", legacy.toString());
        when(db.queryForList(anyString(), eq(connection)))
                .thenReturn(List.of(Map.of("configuration", "{\"model\":\"fixture\"}")));

        when(db.queryForList(anyString(), eq("IMAGE_CLASSIFICATION"), eq(false), eq("image-classification@1.0.0")))
                .thenReturn(List.of(Map.of("id", image)));
        assertEquals(image, manager.select(connection, "IMAGE_CLASSIFICATION", "image-classification", "1.0.0").workerId());

        when(db.queryForList(anyString(), eq("IMAGE_CLASSIFICATION"), eq(false), eq("image-classification@2.0.0")))
                .thenReturn(List.of());
        when(db.queryForList(anyString(), eq(legacy), eq("IMAGE_CLASSIFICATION"), eq(false))).thenReturn(List.of());
        assertThrows(com.tss.labeling.common.BusinessException.class,
                () -> manager.select(connection, "IMAGE_CLASSIFICATION", "image-classification", "2.0.0"));
    }
}
