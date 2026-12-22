"""第一版能耗数值参考和AI结果约束测试。"""

import unittest
from unittest.mock import Mock

from energy_station_day import reference, selected_result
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
        with self.assertRaises(OnlineModelError):
            worker.annotate_energy_station_day("/sample", {"generation": 1},
                    {"onlineModel": {"protocol": "openai-chat"}, "labels": self.labels()})
        worker.run_inference.assert_not_called()

    def test_retired_bindings_have_no_native_algorithm(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        for version in ("1.0.0", "2.0.0", "3.0.0"):
            self.assertIsNone(worker.native_predictor({"templateId": "time-series-window", "templateVersion": version}))
        self.assertIsNotNone(worker.native_predictor({"templateId": "energy-time-series", "templateVersion": "1.0.0"}))

    def test_worker_selects_only_evidenced_full_day_and_keeps_model_reason(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        sample = self.sample([0.] * 24)
        sample["dailyKwh"] = 0
        sample["historySummary"] = {"hourlyDays": 0, "dailyDays": 0}
        worker.call = Mock(return_value=sample)
        worker.report_stage = Mock()
        worker.run_inference = Mock(return_value={"dayCandidateId": "candidate-1", "eventCandidateIds": [],
                                   "notes": "24小时均为零，实际停运原因需业务确认", "confidence": .8})
        execution = {"templateId": "energy-time-series", "templateVersion": "1.0.0",
                     "onlineModel": {"protocol": "openai-chat"}, "labels": self.labels()}
        predictor = worker.native_predictor(execution)
        result, confidence = predictor("/sample", {"generation": 1}, execution)
        self.assertEqual(confidence, .8)
        self.assertEqual(result["windows"][0]["kind"], "DAY")
        self.assertEqual(result["windows"][0]["endTime"], 86_400_000)
        self.assertIn("业务确认", result["notes"])
        sent = worker.run_inference.call_args.args[5]["messages"][0]["content"]
        self.assertIn("hourlyDays", sent)


if __name__ == "__main__":
    unittest.main()
