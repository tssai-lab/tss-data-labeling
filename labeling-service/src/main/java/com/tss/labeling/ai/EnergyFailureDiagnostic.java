package com.tss.labeling.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.Set;

/** 失败时冻结服务端原始样本中的统计值，不保存Worker传来的任意错误正文。 */
record EnergyFailureDiagnostic(String kind, Integer dailyDays, Integer hourlyDays, Double dailyMedian) {
    private static final String KIND = "ENERGY_REFERENCE_V1";
    static final Set<String> CODES = Set.of("MODEL_ENERGY_HISTORY_INSUFFICIENT",
            "MODEL_ENERGY_ZERO_BASELINE", "MODEL_ENERGY_BASELINE_INVALID");

    static EnergyFailureDiagnostic capture(JsonNode input) {
        JsonNode history = input.path("historySummary");
        JsonNode median = history.path("dailyMedian");
        return new EnergyFailureDiagnostic(KIND, days(history.path("dailyDays")), days(history.path("hourlyDays")),
                median.isNumber() && Double.isFinite(median.asDouble()) ? median.asDouble() : null);
    }

    static EnergyFailureDiagnostic read(ObjectMapper json, Object stored) {
        if (!(stored instanceof String text) || text.length() > 512 || !text.startsWith("{")) return null;
        try {
            var value = json.readValue(text, EnergyFailureDiagnostic.class);
            if (!KIND.equals(value.kind()) || !validDays(value.dailyDays()) || !validDays(value.hourlyDays())
                    || value.dailyMedian() != null && !Double.isFinite(value.dailyMedian())) return null;
            return value;
        } catch (java.io.IOException | IllegalArgumentException failure) {
            return null;
        }
    }

    String message(String code) {
        return switch (code) {
            case "MODEL_ENERGY_HISTORY_INSUFFICIENT" -> "尚未调用模型：前30天历史不足（日值 "
                    + coverage(dailyDays) + "，小时值 " + coverage(hourlyDays)
                    + "），且未命中可独立生成整日标签的其他规则。低／高负荷、尖峰／跌落缺少完整历史依据，不能直接认定正常；请补充历史或人工核查可判定的内容。";
            case "MODEL_ENERGY_ZERO_BASELINE" -> "尚未调用模型：前30天历史日能耗中位数为0 kWh，当前比例规则不能用于高／低负荷判断，且未生成其他整日候选。请核查长期零值的业务含义和零基线判定规则。";
            case "MODEL_ENERGY_BASELINE_INVALID" -> "尚未调用模型：历史日值中位数或小时分位数未提供／无效，未形成整日候选（日值 "
                    + coverage(dailyDays) + "，小时值 " + coverage(hourlyDays) + "）。请检查导入数据和历史统计。";
            default -> null;
        };
    }

    private static Integer days(JsonNode value) {
        return value.isIntegralNumber() && value.canConvertToInt() && validDays(value.asInt()) ? value.asInt() : null;
    }
    private static boolean validDays(Integer value) { return value == null || value >= 0 && value <= 30; }
    private static String coverage(Integer value) { return value == null ? "未提供" : value + "/30天"; }
}
