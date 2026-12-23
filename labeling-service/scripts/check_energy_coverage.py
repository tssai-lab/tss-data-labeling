"""检查全部站点日是否可进入当前AI候选选择，仅用于开发验证，不改变业务流程。"""

from __future__ import annotations

import argparse
from collections import Counter
import json
from pathlib import Path
import sys
from typing import Any, Iterable

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "model-inference"))
from energy_station_day import LABEL_NAMES, reference


def check_coverage(rows: Iterable[dict[str, Any]]) -> dict[str, Any]:
    labels = [{"id": code, "name": code} for code in LABEL_NAMES]
    seen: set[tuple[str, str]] = set()
    stations: set[str] = set()
    counts: Counter[str] = Counter()
    history: Counter[str] = Counter()
    availability: Counter[str] = Counter()
    for row in rows:
        sample = row["energyInput"]
        key = (sample["stationKey"], sample["dateLocal"])
        if key in seen:
            raise ValueError(f"重复站点日：{key[0]}@{key[1]}")
        seen.add(key)
        stations.add(key[0])
        evidence = reference(sample, {}, labels)
        day_codes = {item["code"] for item in evidence["candidates"] if item["kind"] == "DAY"}
        summary = sample.get("historySummary") or {}
        complete = summary.get("hourlyDays") == 30 and summary.get("dailyDays") == 30
        history["complete30Days" if complete else "insufficient30Days"] += 1
        availability["withDayCandidate" if day_codes else "withoutDayCandidate"] += 1
        availability["multipleDayCandidates"] += len(day_codes) > 1
        counts.update(day_codes)
    if not seen:
        raise ValueError("没有可检查的站点日输入")
    return {"scope": "DEVELOPMENT_RULE_COVERAGE_ONLY", "stationDays": len(seen),
            "stations": len(stations), "history": dict(history),
            "candidateAvailability": dict(availability),
            "dayCandidateCounts": {code: counts[code] for code in LABEL_NAMES},
            "notice": "仅检查规则候选可达性，不代表真实AI准确率；沿用平台原有提交、核查、重标和导出流程。"}


def input_rows(path: Path) -> Iterable[dict[str, Any]]:
    with path.open(encoding="utf-8-sig") as source:
        for number, line in enumerate(source, 1):
            if not line.strip():
                continue
            try:
                row = json.loads(line)
                if not isinstance(row, dict) or not isinstance(row.get("energyInput"), dict):
                    raise ValueError("缺少energyInput对象")
                yield row
            except (ValueError, KeyError, TypeError) as failure:
                raise ValueError(f"第{number}行输入错误：{failure}") from failure


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--inputs", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    options = parser.parse_args()
    try:
        report = check_coverage(input_rows(options.inputs))
        with options.output.open("x", encoding="utf-8") as target:
            json.dump(report, target, ensure_ascii=False, indent=2, allow_nan=False)
            target.write("\n")
    except (ValueError, KeyError, TypeError, OSError) as failure:
        parser.exit(2, f"规则覆盖检查失败：{failure}\n")
    print(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
