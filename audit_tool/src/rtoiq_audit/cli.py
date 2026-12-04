"""Command line: python audit_tool/run_audit.py {run,synth} ..."""
from __future__ import annotations

import argparse
import json
import os
import sys

from . import SYNTHETIC_LABEL
from .ingest import FileRejected, list_input_files
from .pipeline import analyse, write_outputs
from .report import build_pdf, inr, pct


def _run(a) -> int:
    paths = list_input_files(a.input)
    if not paths:
        print(f"No CSV files found in {a.input}", file=sys.stderr)
        return 2
    try:
        result = analyse(paths, a.mapping, a.assumptions)
    except FileRejected as e:
        print(f"FILE REJECTED — {e.code}: {e.message}", file=sys.stderr)
        return 3
    os.makedirs(a.out, exist_ok=True)
    write_outputs(result, a.out)
    pdf = build_pdf(result, os.path.join(a.out, "report.pdf"), a.label, a.period, synthetic=a.synthetic)
    v, s = result["validation"], result["summary"]
    print(json.dumps({k: v[k] for k in ("total_rows", "valid_rows", "invalid_rows", "duplicate_rows",
                                        "unresolved_shipments", "cancelled_shipments", "excluded_rows")}, indent=2))
    print(f"Resolved {s['resolved']:,} | RTO rate {pct(s['rto_rate'])} | "
          f"recorded RTO-related charges {inr(result['costs']['recorded']['total_recorded_rto_related'])}")
    print(f"Findings meeting the evidence threshold: {len(result['findings'])}")
    print(f"Report: {pdf}")
    if a.synthetic:
        print(SYNTHETIC_LABEL)
    return 0


def _synth(a) -> int:
    from .synth import write_csv
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    write_csv(a.out, n=a.n, seed=a.seed, messy=not a.clean)
    print(f"Synthetic data written to {a.out} ({SYNTHETIC_LABEL})")
    return 0


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="rtoiq_audit", description="Offline RTO Leakage Audit")
    sub = p.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("run", help="analyse CSV file(s) and build the report")
    r.add_argument("--input", required=True, help="CSV file or folder of CSV files")
    r.add_argument("--out", required=True, help="output folder")
    r.add_argument("--mapping", help="mapping.yaml (recommended for merchant files)")
    r.add_argument("--assumptions", help="assumptions.yaml with merchant-approved cost assumptions")
    r.add_argument("--label", default="Merchant", help="name shown on the cover (use the merchant id if unsure)")
    r.add_argument("--period", default="", help="e.g. 'Aug–Oct 2026'")
    r.add_argument("--synthetic", action="store_true", help="mark every page as synthetic demonstration data")
    r.set_defaults(func=_run)
    s = sub.add_parser("synth", help="write a synthetic dataset")
    s.add_argument("--out", required=True)
    s.add_argument("--n", type=int, default=5000)
    s.add_argument("--seed", type=int, default=7)
    s.add_argument("--clean", action="store_true", help="no deliberately messy rows")
    s.set_defaults(func=_synth)
    a = p.parse_args(argv)
    return a.func(a)
