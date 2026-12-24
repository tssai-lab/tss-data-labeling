"""模型只能选择候选，最终说明必须保留真实数值、冻结阈值和业务限制。"""

from copy import deepcopy
import json
import unittest
from unittest.mock import Mock

from energy_station_day import EnergyValidationError, LABEL_NAMES, reference, selected_result
from worker import Worker


def sample() -> dict:
    return {"stationKey": "SYNTHETIC-EXPLANATION", "dateLocal": "2026-10-04", "dailyKwh": 581.63,
            "series": {"time": [hour * 3_600_000 for hour in range(24)],
                       "value": [24.] * 12 + [24.5] * 11 + [29.19]},
            "historySummary": {"dailyDays": 30, "hourlyDays": 30, "dailyMedian": 341.575,
                               "hourlyP5": 10.02, "hourlyP50": 11.76, "hourlyP99": 23.53}}


def labels() -> list[dict[str, str]]:
    return [{"id": code, "name": code} for code in LABEL_NAMES]


def answer(evidence: dict, code: str) -> dict:
    return {"dayCandidateId": next(item["id"] for item in evidence["candidates"]
                                   if item["code"] == code and item["kind"] == "DAY"),
            "eventCandidateIds": [], "confidence": .95}


class EnergyExplanationTests(unittest.TestCase):
    def test_point_and_interval_can_be_selected_without_daily_label(self) -> None:
        for kind in ["POINT", "INTERVAL"]:
            with self.subTest(kind=kind):
                current = sample()
                if kind == "POINT":
                    current["series"]["value"][18] = 50.
                else:
                    current["series"]["value"][6:12] = [0.] * 6
                evidence = reference(current, {}, labels())
                event = next(item for item in evidence["candidates"] if item["kind"] == kind)
                for day_selection in [{}, {"dayCandidateId": None}]:
                    result = selected_result({**day_selection, "eventCandidateIds": [event["id"]], "confidence": .8}, evidence)
                    self.assertEqual([item["kind"] for item in result["windows"]], [kind])
                    self.assertIn("未选择整日主标签", result["notes"])
                    self.assertIn("18:00" if kind == "POINT" else "[06:00,12:00)", result["notes"])
                with self.assertRaises(EnergyValidationError) as failure:
                    selected_result({"dayCandidateId": None, "eventCandidateIds": [], "confidence": .8}, evidence)
                self.assertEqual(failure.exception.code, "MODEL_OUTPUT_EMPTY_ENERGY_SELECTION")

    def test_worker_accepts_event_only_evidence_and_optional_day_schema(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        current = sample()
        evidence = reference(current, {}, labels())
        evidence["candidates"] = [{"id": "point-only", "code": "spike", "kind": "POINT",
                                   "startTime": 18 * 3_600_000, "endTime": 18 * 3_600_000,
                                   "labelId": "spike", "message": "小时候选", "evidence": {}}]
        worker.call = Mock(return_value=current)
        worker.report_stage = Mock()
        worker.run_inference = Mock(return_value={"dayCandidateId": None,
                                                  "eventCandidateIds": ["point-only"], "confidence": .8})
        from unittest.mock import patch
        with patch("worker.energy_station_day.reference", return_value=evidence):
            result, _ = worker.annotate_energy_station_day("/sample", {}, {
                "templateId": "energy-time-series", "templateVersion": "1.0.0",
                "onlineModel": {"protocol": "openai-chat"}, "labels": labels()})
        self.assertEqual(result["windows"][0]["kind"], "POINT")
        schema = worker.run_inference.call_args.args[5]["response_format"]["schema"]
        self.assertEqual(schema["properties"]["dayCandidateId"]["enum"], [None])

    def test_high_load_notes_use_real_thresholds_and_ignore_model_inventions(self) -> None:
        evidence = reference(sample(), {}, labels())
        chosen = answer(evidence, "high_load")
        result = selected_result(chosen, evidence)
        malicious = selected_result({**chosen, "notes": "没有小时规则，使用±50%突变率，设备已停产"}, evidence)
        self.assertEqual(result, malicious)
        notes = result["notes"]
        self.assertIn("581.63", notes)
        self.assertIn("170.28%", notes)
        self.assertIn("341.575×150%=512.3625", notes)
        self.assertIn("23.53×150%=35.295", notes)
        self.assertIn("最大值29.19 kWh，命中0个小时", notes)
        self.assertIn("10.02×50%=5.01", notes)
        self.assertNotIn("突变率", notes)
        self.assertNotIn("设备已停产", notes)
        self.assertEqual(result["confidence"], .95)

    def test_second_high_load_uses_p99_and_p5_instead_of_p50(self) -> None:
        current = sample()
        current["dailyKwh"] = 553.75
        current["series"]["value"] = [23.] * 12 + [22.75] * 11 + [27.45]
        current["historySummary"].update(hourlyP50=12.2, hourlyP99=26.14)
        evidence = reference(current, {}, labels())
        result = selected_result({**answer(evidence, "high_load"),
                                  "notes": "13.5低于P50=12.2，因此跌落"}, evidence)
        self.assertIn("162.12%", result["notes"])
        self.assertIn("26.14×150%=39.21", result["notes"])
        self.assertIn("最大值27.45 kWh，命中0个小时", result["notes"])
        self.assertNotIn("P50", result["notes"])

    def test_normal_uses_historical_p99_and_does_not_explain_zero_as_standby(self) -> None:
        current = sample()
        current["dailyKwh"] = 20.74
        current["series"]["value"] = [1.09] * 12 + [0., 1.09, 0., 1.09, 0., 2.18, 0., 1.09, 0., 1.09, 0., 1.09]
        current["historySummary"].update(dailyMedian=18.56, hourlyP5=0., hourlyP50=1.09, hourlyP99=18.3529)
        evidence = reference(current, {}, labels())
        result = selected_result({**answer(evidence, "normal"),
                                  "notes": "2.18超过1.09的150%，零值已确认是待机噪声"}, evidence)
        self.assertIn("111.75%", result["notes"])
        self.assertIn("18.3529×150%=27.52935", result["notes"])
        self.assertIn("历史P5=0×50%=0", result["notes"])
        self.assertIn("最大值2.18 kWh，命中0个小时", result["notes"])
        self.assertIn("不能据此认定停产、待机或故障原因", result["notes"])
        self.assertNotIn("待机噪声", result["notes"])
        self.assertNotIn("1.09×150%", result["notes"])

    def test_custom_rules_and_selected_events_have_consistent_explanations(self) -> None:
        current = sample()
        current["series"]["value"][18] = 50.
        evidence = reference(current, {"energyRules": {"highDailyPercent": 175, "spikePercent": 200}}, labels())
        chosen = answer(evidence, "spike")
        point = next(item for item in evidence["candidates"] if item["kind"] == "POINT" and item["code"] == "spike")
        result = selected_result({**chosen, "eventCandidateIds": [point["id"]]}, evidence)
        self.assertIn("23.53×200%=47.06", result["notes"])
        self.assertIn("高负荷规则：日总量>341.575×175%=597.75625 kWh，未触发", result["notes"])
        self.assertIn("本次附加标注：异常尖峰18:00", result["notes"])
        self.assertEqual(result["windows"][1]["kind"], "POINT")
        omitted = selected_result(chosen, evidence)
        self.assertIn("命中1个小时", omitted["notes"])
        self.assertIn("本次未选入附加标注", omitted["notes"])

    def test_missing_negative_and_zero_history_are_described_without_false_baselines(self) -> None:
        for case, code, expected in [
            ("missing", "missing", "缺测小时：03:00"),
            ("negative", "meter_fault", "03:00为-1 kWh"),
            ("zero", "idle_zero", "近30天日值中位数为0"),
            ("short", "idle_zero", "日值历史覆盖5/30天"),
        ]:
            with self.subTest(case=case):
                current = sample()
                if case == "missing":
                    current["series"]["value"][3] = None
                elif case == "negative":
                    current["series"]["value"][3] = -1.
                else:
                    current["series"]["value"] = [0.] * 24
                    current["dailyKwh"] = 0.
                    current["historySummary"]["dailyMedian"] = 0.
                    if case == "short":
                        current["historySummary"].update(dailyDays=5, hourlyDays=4)
                evidence = reference(current, {}, labels())
                notes = selected_result(answer(evidence, code), evidence)["notes"]
                self.assertIn(expected, notes)
                self.assertLessEqual(len(notes), 4000)
                self.assertNotIn("nan", notes.lower())
                self.assertNotIn("inf", notes.lower())

    def test_default_and_custom_prompts_keep_computed_reference_and_require_no_free_text(self) -> None:
        for prompt in ["", "只能选择有依据的候选", "{{output_contract}}"]:
            with self.subTest(prompt=prompt):
                worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
                current = sample()
                evidence = reference(current, {}, labels())
                worker.call = Mock(return_value=current)
                worker.report_stage = Mock()
                worker.run_inference = Mock(return_value=answer(evidence, "high_load"))
                execution = {"templateId": "energy-time-series", "templateVersion": "1.0.0",
                             "onlineModel": {"protocol": "openai-chat"}, "labels": labels(),
                             "specInstructions": "按已保存规范复核候选", "instructions": "本轮补充说明",
                             "reworkReason": "核对计量缺失",
                             "previousAnnotation": {"windows": [{"labelId": "missing"}]},
                             "editorConfig": {"aiPrompt": prompt}}
                result, _ = worker.annotate_energy_station_day("/sample", {}, execution)
                self.assertIn("170.28%", result["notes"])
                completion = worker.run_inference.call_args.args[5]
                schema = completion["response_format"]["schema"]
                self.assertNotIn("notes", schema["required"])
                self.assertNotIn("notes", schema["properties"])
                sent = json.loads(completion["messages"][0]["content"])
                self.assertEqual(sent["reviewFeedback"], "核对计量缺失")
                self.assertEqual(sent["previousAnnotation"], execution["previousAnnotation"])
                contract = json.loads(sent["instructions"]) if prompt == "{{output_contract}}" else sent.get("output_contract", sent)
                self.assertEqual(contract["reference"]["checks"]["spike"]["thresholdKwh"], 35.295)
                self.assertEqual(contract["reference"]["rules"]["dropPercent"], 50)
                self.assertTrue(contract["reference"]["candidates"])
                self.assertEqual(contract["guidelines"], "按已保存规范复核候选")
                self.assertEqual(contract["roundInstructions"], "本轮补充说明")
                self.assertEqual(contract["outputSchema"], schema)
                self.assertEqual(contract["completionRule"]["eventCandidateIds"], [])
                self.assertEqual(contract["outputExamples"][0]["eventCandidateIds"], [])
                self.assertIn("异常点/区间候选列表为空时必须返回[]", contract["completionRule"]["instructions"])

    def test_empty_event_candidates_require_empty_array_and_reject_wrong_ids_or_types(self) -> None:
        evidence = reference(sample(), {}, labels())
        chosen = answer(evidence, "high_load")
        self.assertFalse(any(item["kind"] != "DAY" for item in evidence["candidates"]))
        result = selected_result(chosen, evidence)
        self.assertEqual(len(result["windows"]), 1)
        self.assertTrue(result["notes"].strip())
        for value in [None, "[]", "无", {}, [None], ["high_load"], [chosen["dayCandidateId"]]]:
            with self.subTest(value=value), self.assertRaises(EnergyValidationError) as failure:
                selected_result({**chosen, "eventCandidateIds": value}, evidence)
            self.assertEqual(failure.exception.code, "MODEL_OUTPUT_INVALID_ENERGY_EVENTS")

    def test_assistant_suggestion_uses_the_same_verified_notes_as_batch_worker(self) -> None:
        worker = Worker("http://127.0.0.1:8083", "fixture", {"mode": "timeseries"})
        current = sample()
        evidence = reference(current, {}, labels())
        job = {"jobId": "00000000-0000-0000-0000-000000000001", "remainingMs": 40000,
               "templateId": "energy-time-series", "templateVersion": "1.0.0",
               "onlineModel": {"protocol": "openai-chat"}, "labels": labels()}

        def call(method: str, path: str, body: dict | None = None, **kwargs: object) -> dict | None:
            if path.endswith("/claim"):
                return deepcopy(job)
            if path.endswith("/data"):
                return current
            return None

        worker.call = Mock(side_effect=call)
        worker.report_stage = Mock()
        worker.run_inference = Mock(return_value={**answer(evidence, "high_load"), "notes": "不存在小时规则"})
        self.assertTrue(worker.run_assistant_once())
        output = worker.call.call_args.args[2]
        self.assertIn("23.53×150%=35.295", output["result"]["notes"])
        self.assertNotIn("不存在小时规则", output["result"]["notes"])


if __name__ == "__main__":
    unittest.main()
