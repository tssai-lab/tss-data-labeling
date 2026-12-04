"""Check the platform-owned record data adapter and its pinned codecs."""
import argparse
import importlib.util
from pathlib import Path
import tempfile


def check(record_source: Path) -> None:
    record_source = record_source.resolve(strict=True)
    spec = importlib.util.spec_from_file_location(
        "release_record_codec", record_source / "record_codec.py"
    )
    if spec is None or spec.loader is None:
        raise RuntimeError("Record codec is unavailable")
    codec = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(codec)

    from openpyxl import Workbook
    import pyarrow as pa
    import pyarrow.parquet as pq

    with tempfile.TemporaryDirectory(prefix="record-release-check-") as folder:
        root = Path(folder)
        workbook = Workbook()
        workbook.active.append(["id", "value"])
        workbook.active.append(["001", 0])
        workbook.save(root / "check.xlsx")
        rows = list(codec.parse_file(root / "check.xlsx", "check.xlsx", True))
        if rows[0]["record"] != {"id": "001", "value": 0}:
            raise RuntimeError("XLSX codec changed a cell value")

        pq.write_table(pa.Table.from_pylist([{"id": "001", "value": 0}]), root / "check.parquet")
        rows = list(codec.parse_file(root / "check.parquet", "check.parquet", True))
        if rows[0]["record"]["id"] != "001":
            raise RuntimeError("Parquet codec changed a field value")

        codec.validate_config({"schema": {"type": "object"}})
        codec.validate_result(
            {"name": "甲😀乙"},
            {
                "schemaVersion": "structured-entity-result@1.0.0",
                "entities": [
                    {"id": "entity-1", "path": "/name", "start": 1, "end": 3, "labelId": "person"}
                ],
                "relations": [],
            },
            [],
            True,
            True,
            {},
            require_record_label=False,
            allow_entities=True,
            result_schema_version="structured-entity-result@1.0.0",
            entity_labels=["person"],
        )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--record-adapter-root", type=Path, required=True)
    check(parser.parse_args().record_adapter_root)
    print("Record data adapter runtime check passed")
