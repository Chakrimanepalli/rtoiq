"""End-to-end audit run: ingest -> validate -> metrics -> costs -> NDR -> findings -> outputs."""
from __future__ import annotations

import json
import os

from . import costs, findings, metrics, ndr
from .ingest import list_input_files, load_mapping, load_records
from .validate import validate_records


def analyse(paths: list[str], mapping_path: str | None = None, assumptions_path: str | None = None) -> dict:
    mapping = load_mapping(mapping_path)
    records, files = load_records(paths, mapping)
    df, report = validate_records(records, mapping)
    report["files"] = files
    nd = ndr.ndr_review(df)
    return {
        "df": df,
        "validation": report,
        "summary": metrics.summary(df),
        "payment": metrics.cod_vs_prepaid(df)[0],
        "courier": metrics.courier_performance(df),
        "pincode": metrics.pincode_performance(df),
        "courier_pincode": metrics.courier_pincode(df),
        "exclusions": metrics.exclusions(df),
        "costs": costs.cost_analysis(df, costs.load_assumptions(assumptions_path) if assumptions_path else None),
        "ndr": nd,
        "findings": findings.rank_findings(df, nd),
    }


def write_outputs(result: dict, out_dir: str) -> list[str]:
    os.makedirs(os.path.join(out_dir, "tables"), exist_ok=True)
    written = []

    def save(df, name):
        p = os.path.join(out_dir, "tables", name)
        df.to_csv(p, index=False)
        written.append(p)

    p = os.path.join(out_dir, "normalised.csv")
    result["df"].to_csv(p, index=False)
    written.append(p)
    issues = result["df"][result["df"]["issues"] != ""][["source_file", "source_row", "shipment_id", "issues"]]
    save(issues, "row_issues.csv")
    for key in ("payment", "courier", "pincode", "courier_pincode"):
        save(result[key], f"{key}.csv")
    if result["ndr"].get("available"):
        save(result["ndr"]["by_courier"], "ndr_by_courier.csv")
        save(result["ndr"]["rto_reasons"], "ndr_rto_reasons.csv")
    p = os.path.join(out_dir, "validation_report.json")
    with open(p, "w", encoding="utf-8") as f:
        json.dump(result["validation"], f, indent=2, default=str)
    written.append(p)
    p = os.path.join(out_dir, "findings.json")
    with open(p, "w", encoding="utf-8") as f:
        json.dump(result["findings"], f, indent=2, default=str)
    written.append(p)
    return written


def run(input_path, out_dir, mapping_path=None, assumptions_path=None):
    return analyse(list_input_files(input_path), mapping_path, assumptions_path)
