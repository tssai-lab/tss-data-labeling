package com.tss.labeling.ai;

import static org.junit.jupiter.api.Assertions.*;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

class EnergyFailureDiagnosticTest {
    private final ObjectMapper json = new ObjectMapper();

    @Test void preservesActualHistoryCountsAndDistinguishesZeroBaseline() throws Exception {
        var history = EnergyFailureDiagnostic.capture(json.readTree("""
                {"historySummary":{"dailyDays":5,"hourlyDays":4}}
                """));
        String message = history.message("MODEL_ENERGY_HISTORY_INSUFFICIENT");
        assertTrue(message.contains("5/30天"));
        assertTrue(message.contains("4/30天"));
        assertTrue(message.contains("尚未调用模型"));
        var zero = EnergyFailureDiagnostic.capture(json.readTree("""
                {"historySummary":{"dailyDays":30,"hourlyDays":30,"dailyMedian":0}}
                """));
        assertTrue(zero.message("MODEL_ENERGY_ZERO_BASELINE").contains("中位数为0"));
        assertFalse(zero.message("MODEL_ENERGY_ZERO_BASELINE").contains("历史不足"));
        assertEquals(zero, EnergyFailureDiagnostic.read(json, json.writeValueAsString(zero)));
    }

    @Test void doesNotInventMissingCountsOrReadRawFailureText() throws Exception {
        var absent = EnergyFailureDiagnostic.capture(json.createObjectNode());
        assertTrue(absent.message("MODEL_ENERGY_HISTORY_INSUFFICIENT").contains("未提供"));
        assertFalse(absent.message("MODEL_ENERGY_HISTORY_INSUFFICIENT").contains("0/30天"));
        assertNull(EnergyFailureDiagnostic.read(json, "raw model reply with secret"));
        assertNull(EnergyFailureDiagnostic.read(json, "{\"kind\":\"OTHER\",\"dailyDays\":3}"));
        assertNull(EnergyFailureDiagnostic.read(json, "{\"kind\":\"ENERGY_REFERENCE_V1\",\"dailyDays\":31}"));
        assertNull(EnergyFailureDiagnostic.read(json, "{\"kind\":\"ENERGY_REFERENCE_V1\",\"dailyDays\":-1}"));
        assertNull(absent.message("MODEL_TIMEOUT"));
    }

    @Test void describesTransportInputAndOutputFailuresWithoutCallingThemUnknown() {
        for (String code : new String[]{"MODEL_TIMEOUT", "MODEL_RATE_LIMITED", "MODEL_AUTH_FAILED",
                "MODEL_ENERGY_SERIES_MISSING", "MODEL_ENERGY_POINT_COUNT_INVALID", "MODEL_ENERGY_TIME_AXIS_INVALID",
                "MODEL_ENERGY_VALUE_INVALID", "MODEL_ENERGY_RULES_INVALID", "MODEL_ENERGY_LABELS_UNCONFIGURED",
                "MODEL_OUTPUT_INVALID_ENERGY_DAY", "MODEL_OUTPUT_INVALID_ENERGY_EVENTS",
                "MODEL_OUTPUT_DUPLICATE_ENERGY_EVENTS", "MODEL_OUTPUT_INVALID_ENERGY_NOTES"}) {
            String message = AiService.describeWorkerError(code);
            assertFalse(message.contains("根据错误码排查"), code);
        }
        assertTrue(AiService.describeWorkerError("MODEL_INSUFFICIENT_ENERGY_EVIDENCE").contains("未区分"));
    }

    @Test void assistantShowsKnownReasonsButDoesNotEchoUnrecognizedWorkerText() throws Exception {
        var method = AssistantService.class.getDeclaredMethod("modelError", String.class);
        method.setAccessible(true);
        var known = (com.tss.labeling.common.BusinessException) method.invoke(null, "MODEL_ENERGY_DAILY_TOTAL_INVALID");
        assertEquals("MODEL_ENERGY_DAILY_TOTAL_INVALID", known.code());
        assertTrue(known.getMessage().contains("当日总能耗"));
        var unknown = (com.tss.labeling.common.BusinessException) method.invoke(null, "MODEL_ENERGY_unknown-secret");
        assertEquals("ASSISTANT_MODEL_FAILED", unknown.code());
        assertFalse(unknown.getMessage().contains("unknown-secret"));
        var output = (com.tss.labeling.common.BusinessException) method.invoke(null, "MODEL_OUTPUT_INVALID_ENERGY_NOTES");
        assertTrue(output.getMessage().contains("判定说明"));
    }
}
