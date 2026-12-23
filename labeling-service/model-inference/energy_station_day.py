"""能耗第一版的数值参考与模型结果转换，参考规则不代替业务确认。"""

from __future__ import annotations

from decimal import Decimal
import math
from typing import Any

DEFAULT_RULES = {"lowDailyPercent": 50, "highDailyPercent": 150,
                 "spikePercent": 150, "dropPercent": 50}
LABEL_NAMES = {
    "normal": {"正常", "正常生产"}, "idle_zero": {"停运或零能耗", "全天零能耗", "停运/零能耗"},
    "partial_zero": {"部分时段停运", "部分时段零能耗"}, "low_load": {"低负荷"},
    "high_load": {"高负荷"}, "spike": {"异常尖峰", "尖峰"}, "dip": {"异常跌落", "跌落"},
    "missing": {"数据缺失", "缺测"}, "meter_fault": {"疑似计量故障"},
    "holiday": {"节假日模式"}, "shift_change": {"班次切换"},
}


class EnergyValidationError(ValueError):
    """使用固定错误码区分输入、规范和模型答案问题，不转发原始模型正文。"""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def finite(value: Any) -> bool:
    return type(value) in (int, float) and math.isfinite(value)


def reference(sample: dict[str, Any], configuration: dict[str, Any],
              labels: list[dict[str, str]]) -> dict[str, Any]:
    """使用当前样本及已冻结历史统计，生成有明确边界和数值依据的候选。"""
    if not isinstance(sample, dict):
        raise EnergyValidationError("MODEL_ENERGY_SERIES_MISSING")
    series = sample.get("series")
    if not isinstance(series, dict) or not isinstance(series.get("time"), list) or not isinstance(series.get("value"), list):
        raise EnergyValidationError("MODEL_ENERGY_SERIES_MISSING")
    times, values = series["time"], series["value"]
    if len(times) != 24 or len(values) != 24:
        raise EnergyValidationError("MODEL_ENERGY_POINT_COUNT_INVALID")
    if any(type(time) is not int or time != times[0] + index * 3_600_000 for index, time in enumerate(times)):
        raise EnergyValidationError("MODEL_ENERGY_TIME_AXIS_INVALID")
    if any(value is not None and not finite(value) for value in values):
        raise EnergyValidationError("MODEL_ENERGY_VALUE_INVALID")
    if not isinstance(configuration, dict) or not isinstance(configuration.get("energyRules", {}), dict):
        raise EnergyValidationError("MODEL_ENERGY_RULES_INVALID")
    if not isinstance(labels, list) or not labels or any(not isinstance(label, dict)
            or not isinstance(label.get("id"), str) or not label["id"]
            or not isinstance(label.get("name"), str) for label in labels):
        raise EnergyValidationError("MODEL_ENERGY_LABEL_CONFIG_INVALID")
    rules = {**DEFAULT_RULES, **configuration.get("energyRules", {})}
    for key in DEFAULT_RULES:
        if not finite(rules[key]) or not 0 <= rules[key] <= 10000:
            raise EnergyValidationError("MODEL_ENERGY_RULES_INVALID")
    if (rules["lowDailyPercent"] >= rules["highDailyPercent"]
            or rules["dropPercent"] > 100 or rules["spikePercent"] < 100):
        raise EnergyValidationError("MODEL_ENERGY_RULES_INVALID")
    mapping = {}
    for code, aliases in LABEL_NAMES.items():
        matches = [label["id"] for label in labels if label["id"] == code or label["name"] in aliases]
        if len(matches) == 1:
            mapping[code] = matches[0]
    history = sample.get("historySummary") or {}
    candidates: list[dict[str, Any]] = []
    triggered: set[str] = set()
    unavailable = []
    day_end = times[0] + 86_400_000

    def add(code: str, kind: str, start: int, end: int, message: str, **evidence: Any) -> None:
        triggered.add(code)
        if code not in mapping:
            return
        candidates.append({"id": f"candidate-{len(candidates) + 1}", "code": code,
                           "labelId": mapping[code], "kind": kind, "startTime": start,
                           "endTime": end, "message": message, "evidence": evidence})

    def day(code: str, message: str, **evidence: Any) -> None:
        if any(item["code"] == code and item["kind"] == "DAY" for item in candidates):
            return
        add(code, "DAY", times[0], day_end, message, **evidence)

    for hour, value in enumerate(values):
        if value is None:
            add("missing", "POINT", times[hour], times[hour], f"{hour:02d}:00数据缺失", hour=hour)
            day("missing", "当天存在缺测；缺测不能按零值判断")
        elif value < 0:
            add("meter_fault", "POINT", times[hour], times[hour], "负值需要核查计量口径", valueKwh=value)
            day("meter_fault", "当天存在负能耗读数，需要业务复核")
    if all(value == 0 for value in values):
        day("idle_zero", "24个小时读数全部为0；停产或故障原因仍需业务确认", zeroHours=24)
    else:
        start = 6
        while start <= 22:
            if values[start] != 0:
                start += 1
                continue
            end = start
            while end <= 22 and values[end] == 0:
                end += 1
            if end - start >= 6:
                message = f"06:00至22:00内连续{end - start}个小时为0"
                add("partial_zero", "INTERVAL", times[start], times[0] + end * 3_600_000,
                    message, zeroHours=end - start)
                day("partial_zero", message)
            start = end
    start = 0
    while start < 24:
        value = values[start]
        end = start + 1
        while end < 24 and value is not None and values[end] == value:
            end += 1
        if finite(value) and value > 0 and end - start > 12:
            add("meter_fault", "INTERVAL", times[start], times[0] + end * 3_600_000,
                "连续超过12小时保持相同非零值", constantHours=end - start, valueKwh=value)
            day("meter_fault", "持续恒定的非零读数需要核查计量情况")
        start = end
    total = sample.get("dailyKwh")
    if finite(total) and all(finite(value) for value in values):
        hourly_total = sum(values)
        deviation = abs(total - hourly_total) / max(abs(total), abs(hourly_total), 1e-12)
        if deviation > .10:
            day("meter_fault", "日值与小时合计的相对偏差超过10%", dailyKwh=total,
                hourlySum=hourly_total, deviation=deviation, denominator="max-absolute-total")
    median = history.get("dailyMedian")
    daily_ready = history.get("dailyDays") == 30 and finite(median) and median > 0 and finite(total) and total >= 0
    if daily_ready:
        for code, rule, less in [("low_load", "lowDailyPercent", True), ("high_load", "highDailyPercent", False)]:
            threshold = Decimal(str(median)) * Decimal(str(rules[rule])) / 100
            if (Decimal(str(total)) < threshold) if less else (Decimal(str(total)) > threshold):
                day(code, "当日总量触发近30天日值中位数的参考比例", dailyKwh=total,
                    dailyMedian=median, thresholdKwh=float(threshold), percent=rules[rule])
    else:
        unavailable.append("低/高负荷：缺少完整30日有效日值基线，或基线为0")
    hourly_ready = history.get("hourlyDays") == 30 and all(finite(history.get(key)) and history[key] >= 0
                                                         for key in ["hourlyP5", "hourlyP99"])
    hourly_ready = hourly_ready and history["hourlyP5"] <= history["hourlyP99"]
    if hourly_ready:
        for code, field, rule in [("spike", "hourlyP99", "spikePercent"), ("dip", "hourlyP5", "dropPercent")]:
            threshold = Decimal(str(history[field])) * Decimal(str(rules[rule])) / 100
            for hour, value in enumerate(values):
                if not finite(value) or value < 0:
                    continue
                matches = Decimal(str(value)) > threshold if code == "spike" else 6 <= hour <= 22 and Decimal(str(value)) < threshold
                if matches:
                    add(code, "POINT", times[hour], times[hour], "小时读数触发历史分位数参考比例",
                        hour=hour, valueKwh=value, baselineKwh=history[field], percent=rules[rule], thresholdKwh=float(threshold))
                    day(code, "当天存在触发历史分位数参考比例的小时")
    else:
        unavailable.append("尖峰/跌落：缺少完整30日有效小时基线")
    if not triggered and daily_ready and hourly_ready and all(finite(value) and value >= 0 for value in values):
        day("normal", "数据完整，当前已实现的数值规则未触发异常；仍需结合生产背景复核")
    unavailable.append("班次/节假日：需要实际班次和节假日依据，不能仅凭当前曲线自动认定")
    return {"ruleVersion": "energy-guide-rules@1.0.0", "suggestedOnly": True,
            "rules": {key: rules[key] for key in DEFAULT_RULES}, "history": history,
            "dailyTotalAvailable": finite(total) and total >= 0,
            "unconfiguredLabels": sorted(triggered - mapping.keys()),
            "candidates": candidates, "unavailable": unavailable}


def missing_day_reason(evidence: dict[str, Any]) -> str:
    """仅在没有整日候选时调用，优先指出已命中规则却未配置标签的情况。"""
    if evidence.get("unconfiguredLabels"):
        return "MODEL_ENERGY_LABELS_UNCONFIGURED"
    if evidence.get("dailyTotalAvailable") is False:
        return "MODEL_ENERGY_DAILY_TOTAL_INVALID"
    history = evidence.get("history") or {}
    if history.get("dailyDays", 0) != 30 or history.get("hourlyDays", 0) != 30:
        return "MODEL_ENERGY_HISTORY_INSUFFICIENT"
    if history.get("dailyMedian") == 0:
        return "MODEL_ENERGY_ZERO_BASELINE"
    return "MODEL_ENERGY_BASELINE_INVALID"


def selected_result(answer: dict[str, Any], evidence: dict[str, Any]) -> dict[str, Any]:
    """只接受模型选择已计算的候选，拒绝虚构时间、标签和规则命中。"""
    candidates = {candidate["id"]: candidate for candidate in evidence["candidates"]}
    daily = answer.get("dayCandidateId")
    events = answer.get("eventCandidateIds", [])
    if not isinstance(daily, str) or daily not in candidates or candidates[daily]["kind"] != "DAY":
        raise EnergyValidationError("MODEL_OUTPUT_INVALID_ENERGY_DAY")
    if not isinstance(events, list) or any(not isinstance(item, str) for item in events):
        raise EnergyValidationError("MODEL_OUTPUT_INVALID_ENERGY_EVENTS")
    if len(events) != len(set(events)):
        raise EnergyValidationError("MODEL_OUTPUT_DUPLICATE_ENERGY_EVENTS")
    if any(item not in candidates or candidates[item]["kind"] == "DAY" for item in events):
        raise EnergyValidationError("MODEL_OUTPUT_INVALID_ENERGY_EVENTS")
    notes, confidence = answer.get("notes"), answer.get("confidence")
    if not isinstance(notes, str) or not notes.strip() or len(notes) > 4000:
        raise EnergyValidationError("MODEL_OUTPUT_INVALID_ENERGY_NOTES")
    if not finite(confidence) or not 0 <= confidence <= 1:
        raise EnergyValidationError("MODEL_OUTPUT_INVALID_CONFIDENCE")
    windows = [{key: candidates[item][key] for key in ["id", "kind", "startTime", "endTime", "labelId"]}
               for item in [daily, *events]]
    return {"schemaVersion": "1.0.0", "windows": windows, "notes": notes.strip(), "confidence": confidence}
