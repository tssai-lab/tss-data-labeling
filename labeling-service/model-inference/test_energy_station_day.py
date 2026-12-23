"""第一版能耗数值参考和AI结果约束测试。"""

import unittest
from unittest.mock import Mock

from energy_station_day import EnergyValidationError, missing_day_reason, reference, selected_result
from worker import Worker, OnlineModelError


class EnergyStationDayTests(unittest.TestCase):
    def sample(self, values: list[float | None] | None = None) -> dict:
        values = values if values is not None else [float(index + 1) for index in range(24)]
        return {"stationKey": "ST-test", "dateLocal": "2026-10-01", "dailyKwh": 300,
                "series": {"time": [index * 3_600_000 for index in range(24)], "value": values},
                "historySummary": {"hourlyDays": 30, "dailyDays": 30, "dailyMedian": 300,
                                   "hourlyP5": 0, "hourlyP99": 100}}

    def labels(self) -> list[dict[str, str]]:
        return [{"id": code, "name": code} for code in ["normal", "idle_zero", "missing", "partial_zero",
                "spike", "dip", "low_load", "high_load", "meter_fault"]]

    def test_missing_history_does_not_produce_normal(self) -> None:
        sample = self.sample()
        sample["historySummary"] = {"hourlyDays": 29, "dailyDays": 29}
        self.assertEqual(reference(sample, {}, self.labels())["candidates"], [])

    def test_full_day_and_hourly_point_have_distinct_boundaries(self) -> None:
        sample = self.sample()
        sample["series"]["value"][18] = 200
        sample["dailyKwh"] = sum(sample["series"]["value"])
        evidence = reference(sample, {}, self.labels())
        daily = next(item for item in evidence["candidates"] if item["code"] == "spike" and item["kind"] == "DAY")
        point = next(item for item in evidence["candidates"] if item["code"] == "spike" and item["kind"] == "POINT")
        self.assertEqual(daily["endTime"], 86_400_000)
        self.assertEqual(point["startTime"], point["endTime"])
        self.assertEqual(point["evidence"]["thresholdKwh"], 150)
        result = selected_result({"dayCandidateId": daily["id"], "eventCandidateIds": [point["id"]],
                                  "notes": "18时超过历史参考值，需要复核", "confidence": .7}, evidence)
        self.assertEqual(len(result["windows"]), 2)
        self.assertEqual(result["schemaVersion"], "1.0.0")

    def test_custom_threshold_changes_candidate_without_changing_sample(self) -> None:
        sample = self.sample()
        sample["dailyKwh"] = 140
        sample["series"]["value"] = [140 / 24] * 24
        default = reference(sample, {}, self.labels())
        changed = reference(sample, {"energyRules": {"lowDailyPercent": 40}}, self.labels())
        self.assertTrue(any(item["code"] == "low_load" for item in default["candidates"]))
        self.assertFalse(any(item["code"] == "low_load" for item in changed["candidates"]))

    def test_unknown_label_cannot_turn_anomaly_into_normal(self) -> None:
        evidence = reference(self.sample([0.] * 24), {}, [{"id": "normal", "name": "正常"}])
        self.assertFalse(evidence["candidates"])

    def test_rejects_unknown_or_duplicate_model_selections(self) -> None:
        evidence = reference(self.sample([0.] * 24), {}, self.labels())
        daily = next(item for item in evidence["candidates"] if item["kind"] == "DAY")
        for events in [["unknown"], [daily["id"]], ["x", "x"]]:
            with self.subTest(events=events), self.assertRaises(ValueError):
                selected_result({"dayCandidateId": daily["id"], "eventCandidateIds": events,
                                 "notes": "复核", "confidence": .8}, evidence)

    def test_worker_rejects_insufficient_evidence_before_calling_model(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        sample = self.sample()
        sample["historySummary"] = {}
        worker.call = Mock(return_value=sample)
        worker.report_stage = Mock()
        worker.run_inference = Mock()
        with self.assertRaises(OnlineModelError) as failure:
            worker.annotate_energy_station_day("/sample", {"generation": 1},
                    {"onlineModel": {"protocol": "openai-chat"}, "labels": self.labels()})
        self.assertEqual(failure.exception.code, "MODEL_ENERGY_HISTORY_INSUFFICIENT")
        worker.run_inference.assert_not_called()

    def test_zero_baseline_and_missing_label_have_distinct_failures(self) -> None:
        sample = self.sample()
        sample["historySummary"]["dailyMedian"] = 0
        evidence = reference(sample, {}, self.labels())
        self.assertFalse(evidence["candidates"])
        self.assertEqual(missing_day_reason(evidence), "MODEL_ENERGY_ZERO_BASELINE")
        zero = self.sample([0.] * 24)
        zero["dailyKwh"] = 0
        evidence = reference(zero, {}, [{"id": "normal", "name": "正常"}])
        self.assertIn("idle_zero", evidence["unconfiguredLabels"])
        self.assertEqual(missing_day_reason(evidence), "MODEL_ENERGY_LABELS_UNCONFIGURED")

    def test_missing_daily_total_does_not_blame_a_valid_history_baseline(self) -> None:
        sample = self.sample()
        sample["dailyKwh"] = None
        evidence = reference(sample, {}, self.labels())
        self.assertFalse(evidence["candidates"])
        self.assertEqual(missing_day_reason(evidence), "MODEL_ENERGY_DAILY_TOTAL_INVALID")
        with self.assertRaises(EnergyValidationError) as failure:
            reference(self.sample(), {"energyRules": []}, self.labels())
        self.assertEqual(failure.exception.code, "MODEL_ENERGY_RULES_INVALID")
        with self.assertRaises(EnergyValidationError) as failure:
            reference(self.sample(), {}, [])
        self.assertEqual(failure.exception.code, "MODEL_ENERGY_LABEL_CONFIG_INVALID")

    def test_invalid_series_reports_the_actual_input_problem(self) -> None:
        for case, expected in [("count", "MODEL_ENERGY_POINT_COUNT_INVALID"),
                               ("time", "MODEL_ENERGY_TIME_AXIS_INVALID"),
                               ("value", "MODEL_ENERGY_VALUE_INVALID"),
                               ("series", "MODEL_ENERGY_SERIES_MISSING")]:
            sample = self.sample()
            if case == "count": sample["series"]["time"].pop()
            elif case == "time": sample["series"]["time"][5] = 0
            elif case == "value": sample["series"]["value"][5] = "bad"
            else: sample.pop("series")
            with self.subTest(case=case), self.assertRaises(EnergyValidationError) as failure:
                reference(sample, {}, self.labels())
            self.assertEqual(failure.exception.code, expected)

    def test_invalid_answer_reports_day_events_and_confidence_separately(self) -> None:
        sample = self.sample([0.] * 24)
        sample["dailyKwh"] = 0
        evidence = reference(sample, {}, self.labels())
        daily = next(item["id"] for item in evidence["candidates"] if item["kind"] == "DAY")
        original = {"dayCandidateId": daily, "eventCandidateIds": [], "notes": "核查依据", "confidence": .8}
        cases = [("dayCandidateId", "unknown", "MODEL_OUTPUT_INVALID_ENERGY_DAY"),
                 ("eventCandidateIds", ["unknown"], "MODEL_OUTPUT_INVALID_ENERGY_EVENTS"),
                 ("eventCandidateIds", ["x", "x"], "MODEL_OUTPUT_DUPLICATE_ENERGY_EVENTS"),
                 ("confidence", 2, "MODEL_OUTPUT_INVALID_CONFIDENCE")]
        for field, value, code in cases:
            with self.subTest(field=field, code=code), self.assertRaises(EnergyValidationError) as failure:
                selected_result({**original, field: value}, evidence)
            self.assertEqual(failure.exception.code, code)

    def test_retired_bindings_have_no_native_algorithm(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        for version in ("1.0.0", "2.0.0", "3.0.0"):
            self.assertIsNone(worker.native_predictor({"templateId": "time-series-window", "templateVersion": version}))
        self.assertIsNotNone(worker.native_predictor({"templateId": "energy-time-series", "templateVersion": "1.0.0"}))

    def test_worker_selects_only_evidenced_full_day_and_builds_verified_reason(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        sample = self.sample([0.] * 24)
        sample["dailyKwh"] = 0
        sample["historySummary"] = {"hourlyDays": 0, "dailyDays": 0}
        worker.call = Mock(return_value=sample)
        worker.report_stage = Mock()
        worker.run_inference = Mock(return_value={"dayCandidateId": "candidate-1", "eventCandidateIds": [],
                                   "notes": "所有设备已确认停产，无需业务核实", "confidence": .8})
        execution = {"templateId": "energy-time-series", "templateVersion": "1.0.0",
                     "onlineModel": {"protocol": "openai-chat"}, "labels": self.labels()}
        predictor = worker.native_predictor(execution)
        result, confidence = predictor("/sample", {"generation": 1}, execution)
        self.assertEqual(confidence, .8)
        self.assertEqual(result["windows"][0]["kind"], "DAY")
        self.assertEqual(result["windows"][0]["endTime"], 86_400_000)
        self.assertIn("业务确认", result["notes"])
        self.assertNotIn("所有设备已确认停产", result["notes"])
        self.assertIn("24个小时全部为0", result["notes"])
        sent = worker.run_inference.call_args.args[5]["messages"][0]["content"]
        self.assertIn("hourlyDays", sent)


if __name__ == "__main__":
    unittest.main()
