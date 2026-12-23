"""开发检查应保留全部输入，明确区分历史不足、规则命中和缺测。"""

from copy import deepcopy
import unittest

from check_energy_coverage import check_coverage


def sample(station: str = "TEST") -> dict:
    return {"energyInput": {"stationKey": station, "dateLocal": "2026-10-01",
            "series": {"time": [hour * 3600000 for hour in range(24)],
                       "value": [float(hour + 1) for hour in range(24)]},
            "dailyKwh": 300, "historySummary": {"dailyDays": 30, "hourlyDays": 30,
                    "dailyMedian": 300, "hourlyP5": 0, "hourlyP99": 100}}}


class EnergyCoverageTests(unittest.TestCase):
    def test_keeps_inputs_without_candidates_and_counts_all_station_days(self) -> None:
        first, second = sample("A"), sample("B")
        second["energyInput"]["historySummary"] = {}
        report = check_coverage([first, second])
        self.assertEqual(report["stationDays"], 2)
        self.assertEqual(report["candidateAvailability"]["withoutDayCandidate"], 1)
        self.assertEqual(report["dayCandidateCounts"]["normal"], 1)
        self.assertEqual(report["history"]["insufficient30Days"], 1)
        self.assertNotIn("sampling", report)
        self.assertNotIn("aiAccuracy", report)

    def test_rejects_duplicate_or_empty_inputs(self) -> None:
        row = sample()
        with self.assertRaises(ValueError):
            check_coverage([row, deepcopy(row)])
        with self.assertRaises(ValueError):
            check_coverage([])

    def test_missing_is_not_counted_as_zero_energy(self) -> None:
        row = sample()
        row["energyInput"]["series"]["value"] = [None] * 24
        report = check_coverage([row])
        self.assertEqual(report["dayCandidateCounts"]["missing"], 1)
        self.assertEqual(report["dayCandidateCounts"]["idle_zero"], 0)


if __name__ == "__main__":
    unittest.main()
