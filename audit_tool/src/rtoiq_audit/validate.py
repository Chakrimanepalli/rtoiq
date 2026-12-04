"""Row-level normalisation and validation. Every row is kept and given issue codes; nothing is dropped silently."""
from __future__ import annotations

import math
import re
from collections import Counter
from datetime import datetime

import pandas as pd

from .ingest import Mapping
from .schema import (CHARGE_FIELDS, DATE_FIELDS, DATETIME_FIELDS, DEFAULT_PAYMENT_MAP,
                     DEFAULT_STATUS_MAP, FIELDS, MONEY_FIELDS, PINCODE_FIELDS, PINCODE_RE, RESOLVED)

ISSUE_TEXT = {
    "D_DUP_ROW": "Exact duplicate of an earlier row: excluded from all analysis",
    "D_DUP_ID": "Shipment id seen earlier with different values: first copy kept, this one excluded",
    "V_ID_MISSING": "No shipment id: kept, cannot be checked for duplicates",
    "V_DATE": "Unparseable date or timestamp: value left empty, row kept",
    "V_PINCODE": "Invalid destination pincode: excluded from pincode tables",
    "V_MONEY": "Non-numeric or negative amount: value left empty, row kept",
    "V_NEG_CHARGE": "Negative charge: value left empty, row kept",
    "V_STATUS_MISSING": "No final status: treated as UNKNOWN, excluded from rates",
    "V_STATUS_UNKNOWN": "Status not in status map: treated as UNKNOWN, excluded from rates",
    "V_PAYMENT": "Payment mode missing or not mapped: excluded from COD/prepaid splits",
    "V_COURIER_MISSING": "No courier name: excluded from courier tables",
    "V_ATTEMPT_COUNT": "Attempt count not a whole number >= 0: value left empty",
    "V_ATTEMPT_ORDER": "Attempt timestamps out of order or after final event: flagged for NDR review",
    "V_STATUS_CONFLICT": "Status contradicts timestamps (e.g. RTO with delivered date): excluded from rates until reviewed",
}
EXCLUDING = {"D_DUP_ROW", "D_DUP_ID"}

_ISO = ["%Y-%m-%d", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"]
_TEXT = ["%d-%b-%Y", "%d %b %Y", "%d-%b-%Y %H:%M", "%d %b %Y %H:%M", "%d-%B-%Y", "%d %B %Y"]


def parse_datetime(raw: str, date_format: str = "dd/mm/yyyy"):
    """Return datetime or None. Slash/dash day-month order follows the mapping's date_format."""
    s = str(raw or "").strip()
    if not s:
        return None
    s = re.sub(r"\.\d+$", "", s.replace("Z", ""))
    dm = date_format.lower().startswith("dd")
    slash = (["%d/%m/%Y", "%d-%m-%Y", "%d/%m/%Y %H:%M", "%d/%m/%Y %H:%M:%S", "%d-%m-%Y %H:%M", "%d/%m/%y"]
             if dm else
             ["%m/%d/%Y", "%m-%d-%Y", "%m/%d/%Y %H:%M", "%m/%d/%Y %H:%M:%S", "%m-%d-%Y %H:%M", "%m/%d/%y"])
    for fmt in _ISO + slash + _TEXT:
        try:
            return datetime.strptime(s, fmt)
        except ValueError:
            continue
    return None


def parse_money(raw: str):
    """Return (value or None, ok). Blank -> (None, True)."""
    s = str(raw or "").strip()
    if not s:
        return None, True
    s = re.sub(r"(?i)(₹|rs\.?|inr)", "", s).replace(",", "").replace(" ", "")
    neg = s.startswith("(") and s.endswith(")")
    s = s.strip("()")
    try:
        v = float(s)
    except ValueError:
        return None, False
    if math.isnan(v) or math.isinf(v):
        return None, False
    return (-v if neg else v), True


def parse_pincode(raw: str):
    s = re.sub(r"\s+", "", str(raw or ""))
    if re.fullmatch(r"\d{6}\.0+", s):
        s = s.split(".")[0]
    if not s:
        return None, True
    return (s, True) if PINCODE_RE.match(s) else (None, False)


def normalise_courier(raw: str, courier_map: dict):
    s = re.sub(r"\s+", " ", str(raw or "")).strip()
    if not s:
        return None
    if s.lower() in courier_map:
        return courier_map[s.lower()]
    return s.title() if (s.isupper() or s.islower()) else s


def validate_records(records: list[dict], mapping: Mapping | None):
    """Return (DataFrame of normalised rows, validation report dict)."""
    mp = mapping or Mapping()
    status_map = {**DEFAULT_STATUS_MAP, **mp.status_map}
    payment_map = {**DEFAULT_PAYMENT_MAP, **mp.payment_map}
    seen_raw: set = set()
    seen_id: dict = {}
    out = []
    for rec in records:
        issues: list[str] = []
        row = {"source_file": rec["_source_file"], "source_row": rec["_source_row"]}

        if rec["_raw_key"] in seen_raw:
            issues.append("D_DUP_ROW")
        seen_raw.add(rec["_raw_key"])

        sid = rec["shipment_id"].strip()
        row["shipment_id"] = sid or None
        if not sid:
            issues.append("V_ID_MISSING")
        elif "D_DUP_ROW" not in issues:
            if sid in seen_id:
                issues.append("D_DUP_ID")
            else:
                seen_id[sid] = True

        for f in DATE_FIELDS + DATETIME_FIELDS:
            v = parse_datetime(rec[f], mp.date_format)
            if rec[f].strip() and v is None:
                issues.append("V_DATE")
            row[f] = v

        for f in PINCODE_FIELDS:
            v, ok = parse_pincode(rec[f])
            if not ok and f == "destination_pincode":
                issues.append("V_PINCODE")
            row[f] = v

        for f in MONEY_FIELDS:
            v, ok = parse_money(rec[f])
            if not ok:
                issues.append("V_MONEY")
            elif v is not None and v < 0:
                issues.append("V_NEG_CHARGE" if f in CHARGE_FIELDS else "V_MONEY")
                v = None
            row[f] = v

        st = rec["final_status"].strip()
        if not st:
            issues.append("V_STATUS_MISSING")
            row["final_status"] = "UNKNOWN"
        elif st.lower() in status_map:
            row["final_status"] = status_map[st.lower()]
        elif st.upper() in {"DELIVERED", "RTO", "PENDING", "CANCELLED", "LOST_DAMAGED"}:
            row["final_status"] = st.upper()
        else:
            issues.append("V_STATUS_UNKNOWN")
            row["final_status"] = "UNKNOWN"
        row["raw_status"] = st

        pm = rec["payment_mode"].strip().lower()
        row["payment_mode"] = payment_map.get(pm)
        if row["payment_mode"] is None:
            issues.append("V_PAYMENT")

        row["courier_name"] = normalise_courier(rec["courier_name"], mp.courier_map)
        if row["courier_name"] is None:
            issues.append("V_COURIER_MISSING")
        row["courier_service"] = rec["courier_service"].strip() or None

        ac = rec["attempt_count"].strip()
        row["attempt_count"] = None
        if ac:
            try:
                fv = float(ac)
                if fv < 0 or fv != int(fv):
                    raise ValueError
                row["attempt_count"] = int(fv)
            except ValueError:
                issues.append("V_ATTEMPT_COUNT")

        q = rec["quantity"].strip()
        try:
            row["quantity"] = int(float(q)) if q else None
        except ValueError:
            row["quantity"] = None
        for f in ("ndr_status", "failure_reason", "sku"):
            row[f] = rec[f].strip() or None

        fa, la = row["first_attempt_at"], row["last_attempt_at"]
        final_evt = row["delivered_at"] or row["rto_at"]
        if (fa and la and la < fa) or (la and final_evt and la > final_evt):
            issues.append("V_ATTEMPT_ORDER")
        if (row["final_status"] == "DELIVERED" and row["rto_at"]) or (row["final_status"] == "RTO" and row["delivered_at"]):
            issues.append("V_STATUS_CONFLICT")

        row["issues"] = ";".join(dict.fromkeys(issues))
        row["excluded"] = any(i in EXCLUDING for i in issues)
        row["in_resolved"] = (not row["excluded"] and row["final_status"] in RESOLVED
                              and "V_STATUS_CONFLICT" not in issues)
        out.append(row)

    cols = ["source_file", "source_row"] + FIELDS + ["raw_status", "issues", "excluded", "in_resolved"]
    df = pd.DataFrame(out, columns=cols)
    return df, build_report(df)


def build_report(df: pd.DataFrame) -> dict:
    codes = Counter(c for s in df["issues"] for c in s.split(";") if c)
    has_v = df["issues"].str.contains(r"(?:^|;)V_", regex=True)
    dup = df["excluded"]
    analysed = df[~dup]
    return {
        "total_rows": int(len(df)),
        "valid_rows": int((df["issues"] == "").sum()),
        "invalid_rows": int((has_v & ~dup).sum()),
        "duplicate_rows": int(dup.sum()),
        "excluded_rows": int(dup.sum()),
        "analysed_rows": int(len(analysed)),
        "unresolved_shipments": int(analysed["final_status"].isin(["PENDING", "LOST_DAMAGED", "UNKNOWN"]).sum()),
        "cancelled_shipments": int((analysed["final_status"] == "CANCELLED").sum()),
        "status_conflicts": int(analysed["issues"].str.contains("V_STATUS_CONFLICT").sum()),
        "issue_counts": dict(sorted(codes.items())),
        "issue_text": {k: ISSUE_TEXT[k] for k in sorted(codes)},
    }
