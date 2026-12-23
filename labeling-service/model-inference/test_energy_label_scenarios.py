"""指南标签的数值边界补测；合成异常不混入原始数据或AI准确率集。"""

from copy import deepcopy
import unittest

from energy_station_day import LABEL_NAMES, reference, selected_result


def sample() -> dict:
    return {"stationKey": "SYNTHETIC-ONLY", "dateLocal": "2026-10-01",
            "series": {"time": [hour * 3600000 for hour in range(24)],
                       "value": [float(hour + 1) for hour in range(24)]},
            "dailyKwh": 300,
            "historySummary": {"dailyDays": 30, "hourlyDays": 30, "dailyMedian": 300,
                               "hourlyP5": 0, "hourlyP99": 100}}


def codes(task: dict, configuration: dict | None = None) -> set[str]:
    labels = [{"id": code, "name": code} for code in LABEL_NAMES]
    return {item["code"] for item in reference(task, configuration or {}, labels)["candidates"]}


class EnergyLabelScenarioTests(unittest.TestCase):
    def test_zero_and_missing_are_distinct_and_all_missing_does_not_become_idle(self) -> None:
        task = sample()
        task["series"]["value"] = [0.] * 24
        task["dailyKwh"] = 0
        self.assertIn("idle_zero", codes(task))
        task["series"]["value"] = [None] * 24
        self.assertIn("missing", codes(task))
        self.assertNotIn("idle_zero", codes(task))
        self.assertNotIn("normal", codes(task))

    def test_partial_zero_minimum_six_hours_and_end_of_day_boundary(self) -> None:
        task = sample()
        for hours, expected in [(range(6, 11), False), (range(6, 12), True), (range(17, 23), True)]:
            current = deepcopy(task)
            for hour in hours:
                current["series"]["value"][hour] = 0
            current["dailyKwh"] = sum(current["series"]["value"])
            self.assertEqual("partial_zero" in codes(current), expected)

    def test_daily_thresholds_are_strict_and_configurable(self) -> None:
        for value, present, absent in [(150, None, "low_load"), (149, "low_load", None),
                                       (450, None, "high_load"), (451, "high_load", None)]:
            task = sample()
            task["dailyKwh"] = value
            if present:
                self.assertIn(present, codes(task))
            if absent:
                self.assertNotIn(absent, codes(task))

    def test_spike_and_dip_equal_threshold_do_not_trigger(self) -> None:
        task = sample()
        task["series"]["value"][18] = 150
        self.assertNotIn("spike", codes(task))
        task["series"]["value"][18] = 150.01
        self.assertIn("spike", codes(task))
        task = sample()
        task["historySummary"]["hourlyP5"] = 10
        task["series"]["value"][6] = 5
        self.assertNotIn("dip", codes(task))
        task["series"]["value"][6] = 4.99
        self.assertIn("dip", codes(task))

    def test_meter_fault_covers_negative_constant_and_reconciliation(self) -> None:
        task = sample()
        task["series"]["value"][2] = -1
        self.assertIn("meter_fault", codes(task))
        task = sample()
        task["series"]["value"][:12] = [2.] * 12
        task["dailyKwh"] = sum(task["series"]["value"])
        self.assertNotIn("meter_fault", codes(task))
        task["series"]["value"][12] = 2.
        task["dailyKwh"] = sum(task["series"]["value"])
        self.assertIn("meter_fault", codes(task))
        task = sample()
        task["series"]["value"] = [3.] * 12 + [4.5] * 12  # 小时合计90。
        task["dailyKwh"] = 100
        self.assertNotIn("meter_fault", codes(task))
        task["dailyKwh"] = 101
        self.assertIn("meter_fault", codes(task))

    def test_insufficient_history_and_zero_median_do_not_invent_relative_labels(self) -> None:
        task = sample()
        task["historySummary"].update(hourlyDays=29, dailyDays=29)
        self.assertFalse(codes(task))
        task["historySummary"].update(hourlyDays=30, dailyDays=30, dailyMedian=0)
        self.assertNotIn("high_load", codes(task))
        self.assertNotIn("normal", codes(task))

    def test_calendar_or_shift_are_not_invented_from_date_or_curve(self) -> None:
        actual = codes(sample())
        self.assertNotIn("holiday", actual)
        self.assertNotIn("shift_change", actual)
        self.assertIn("normal", actual)

    def test_each_numeric_label_produces_a_model_selectable_day(self) -> None:
        examples = {"normal": sample()}
        for code in ("idle_zero", "missing", "partial_zero", "low_load", "high_load", "spike", "dip", "meter_fault"):
            task = sample()
            if code in ("idle_zero", "missing"):
                task["series"]["value"] = [0. if code == "idle_zero" else None] * 24
                task["dailyKwh"] = 0
            elif code == "partial_zero":
                task["series"]["value"][6:12] = [0.] * 6
            elif code == "low_load":
                task["dailyKwh"] = 149
            elif code == "high_load":
                task["dailyKwh"] = 451
            elif code == "spike":
                task["series"]["value"][18] = 151
            elif code == "dip":
                task["historySummary"]["hourlyP5"] = 10
                task["series"]["value"][6] = 1
            else:
                task["series"]["value"][3] = -1
            examples[code] = task
        for code, task in examples.items():
            with self.subTest(code=code):
                evidence = reference(task, {}, [{"id": name, "name": name} for name in LABEL_NAMES])
                day = next(item for item in evidence["candidates"] if item["code"] == code and item["kind"] == "DAY")
                events = [item["id"] for item in evidence["candidates"] if item["code"] == code and item["kind"] != "DAY"]
                result = selected_result({"dayCandidateId": day["id"], "eventCandidateIds": events,
                                          "notes": "合成场景的数值证据核对", "confidence": .8}, evidence)
                self.assertEqual(result["windows"][0]["labelId"], code)


if __name__ == "__main__":
    unittest.main()
