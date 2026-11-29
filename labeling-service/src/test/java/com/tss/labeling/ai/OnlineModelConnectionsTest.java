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
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class OnlineModelConnectionsTest {
    @Test
    void nativeProjectsRouteToTheirConfiguredOnlineWorkers() {
        var db = mock(JdbcTemplate.class);
        var manager = new OnlineModelConnections(new WorkflowStore(db, new ObjectMapper()),
                mock(OnlineModelCredentials.class));
        UUID connection = UUID.randomUUID();
        UUID image = UUID.randomUUID();
        UUID series = UUID.randomUUID();
        ReflectionTestUtils.setField(manager, "imageWorker", image.toString());
        ReflectionTestUtils.setField(manager, "seriesWorker", series.toString());
        when(db.queryForList(anyString(), eq(connection)))
                .thenReturn(List.of(Map.of("configuration", "{\"model\":\"fixture\"}")));

        assertEquals(image, manager.select(connection, "COMPUTER_VISION").workerId());
        assertEquals(series, manager.select(connection, "TIME_SERIES").workerId());
        assertEquals(image, manager.select(connection, "IMAGE_CLASSIFICATION").workerId());
        assertEquals(series, manager.select(connection, "TIMESERIES_ANNOTATION").workerId());
    }
}
