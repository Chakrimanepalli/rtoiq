"""NDR and delivery-attempt review. Flags patterns for manual review; never concludes misconduct."""
from __future__ import annotations

import pandas as pd

from . import MIN_SAMPLE
from .metrics import analysed

NDR_FIELDS = ["attempt_count", "first_attempt_at", "last_attempt_at", "failure_reason"]

REASON_RULES = [
    ("Customer unavailable", ("not available", "unavailable", "not reachable", "door locked", "customer not", "no response", "out of station")),
    ("Address issue", ("address", "incomplete", "wrong", "pincode", "not serviceable", "landmark")),
    ("Refused / cancelled by customer", ("refus", "reject", "not accepted", "cancel", "does not want", "not interested")),
    ("COD payment issue", ("cash not ready", "no cash", "cod amount", "payment")),
]


def reason_category(raw) -> str | None:
    if raw is None or raw != raw:
        return None
    s = str(raw).lower()
    for label, words in REASON_RULES:
        if any(w in s for w in words):
            return label
    return "Other / unclear"


def ndr_review(df: pd.DataFrame) -> dict:
    a = analysed(df)
    present = {f: int(a[f].notna().sum()) for f in NDR_FIELDS}
    if not any(present.values()):
        return {"available": False, "field_coverage": present,
                "note": "No attempt count, attempt timestamps or failure reasons in the data. NDR review skipped."}
    a = a.copy()
    a["reason_category"] = a["failure_reason"].map(reason_category)
    rto = a[a["in_resolved"] & (a["final_status"] == "RTO")]
    gap = (a["last_attempt_at"] - a["first_attempt_at"]).dt.total_seconds() / 3600
    a["zero_gap_multi"] = (a["attempt_count"].fillna(0) >= 2) & (gap.fillna(1) < 1)
    a["missing_ts"] = (a["attempt_count"].fillna(0) >= 1) & a["first_attempt_at"].isna()
    a["seq_conflict"] = a["issues"].str.contains("V_ATTEMPT_ORDER")

    dist = (a.dropna(subset=["attempt_count"]).groupby(["final_status", "attempt_count"]).size()
            .rename("shipments").reset_index())

    rows = []
    for courier, g in a.dropna(subset=["courier_name"]).groupby("courier_name"):
        r = g[g["in_resolved"] & (g["final_status"] == "RTO")]
        known = r["attempt_count"].notna()
        rows.append({
            "courier_name": courier,
            "rto_shipments": len(r),
            "rto_with_attempt_count": int(known.sum()),
            "rto_zero_attempts": int((r["attempt_count"] == 0).sum()),
            "rto_single_attempt": int((r["attempt_count"] == 1).sum()),
            "multi_attempt_under_1h": int(g["zero_gap_multi"].sum()),
            "attempts_without_timestamp": int(g["missing_ts"].sum()),
            "sequence_conflicts": int(g["seq_conflict"].sum()),
            "sample_size_warning": "" if int(known.sum()) >= MIN_SAMPLE else "LOW SAMPLE SIZE",
        })
    by_courier = pd.DataFrame(rows)
    if not by_courier.empty:
        denom = by_courier["rto_with_attempt_count"].where(by_courier["rto_with_attempt_count"] > 0)
        by_courier["share_rto_zero_attempts"] = by_courier["rto_zero_attempts"] / denom
        by_courier["share_rto_single_attempt"] = by_courier["rto_single_attempt"] / denom

    reasons = (rto.dropna(subset=["reason_category", "courier_name"])
               .groupby(["courier_name", "reason_category"]).size().rename("rto_shipments").reset_index())
    return {
        "available": True,
        "field_coverage": present,
        "rows_analysed": int(len(a)),
        "attempt_distribution": dist,
        "by_courier": by_courier,
        "rto_reasons": reasons,
        "totals": {
            "rto_zero_attempts": int((rto["attempt_count"] == 0).sum()),
            "multi_attempt_under_1h": int(a["zero_gap_multi"].sum()),
            "attempts_without_timestamp": int(a["missing_ts"].sum()),
            "sequence_conflicts": int(a["seq_conflict"].sum()),
        },
        "note": ("Patterns below are flagged for manual review with the courier. They are not evidence of "
                 "fake attempts, fraud or misconduct."),
    }
