"""Shipment performance metrics. Rates always use resolved shipments (DELIVERED + RTO) as denominator."""
from __future__ import annotations

import math

import pandas as pd

from . import MIN_SAMPLE

LOW = "LOW SAMPLE SIZE"


def wilson(k: int, n: int, z: float = 1.96):
    """95% Wilson score interval for k successes out of n. Returns (low, high) or (None, None)."""
    if n <= 0:
        return None, None
    p = k / n
    denom = 1 + z * z / n
    centre = (p + z * z / (2 * n)) / denom
    margin = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / denom
    return max(0.0, centre - margin), min(1.0, centre + margin)


def analysed(df: pd.DataFrame) -> pd.DataFrame:
    return df[~df["excluded"]]


def _rate(k, n):
    return (k / n) if n else None


def summary(df: pd.DataFrame) -> dict:
    a = analysed(df)
    st = a["final_status"].value_counts()
    resolved = a[a["in_resolved"]]
    d = int((resolved["final_status"] == "DELIVERED").sum())
    r = int((resolved["final_status"] == "RTO").sum())
    n = d + r
    lo, hi = wilson(r, n)
    return {
        "total_shipments": int(len(a)),
        "delivered": d,
        "rto": r,
        "pending": int(st.get("PENDING", 0)),
        "cancelled": int(st.get("CANCELLED", 0)),
        "lost_damaged": int(st.get("LOST_DAMAGED", 0)),
        "unknown": int(st.get("UNKNOWN", 0)),
        "status_conflicts": int(a["issues"].str.contains("V_STATUS_CONFLICT").sum()),
        "resolved": n,
        "excluded_from_denominator": int(len(a) - n),
        "rto_rate": _rate(r, n),
        "delivery_rate": _rate(d, n),
        "rto_rate_ci": (lo, hi),
    }


def group_rates(df: pd.DataFrame, keys: list[str]) -> pd.DataFrame:
    """Counts and RTO rate per group. Rows with a missing key are left out (reported by the caller)."""
    a = analysed(df).dropna(subset=keys)
    if a.empty:
        return pd.DataFrame(columns=keys + ["total_shipments", "resolved_shipments", "delivered_shipments",
                                            "rto_shipments", "rto_rate", "delivery_rate", "ci_low", "ci_high",
                                            "sample_size_warning"])
    a = a.assign(_d=(a["in_resolved"] & (a["final_status"] == "DELIVERED")).astype(int),
                 _r=(a["in_resolved"] & (a["final_status"] == "RTO")).astype(int))
    g = a.groupby(keys, dropna=True).agg(total_shipments=("final_status", "size"),
                                          delivered_shipments=("_d", "sum"), rto_shipments=("_r", "sum"))
    g = g.reset_index()
    g["resolved_shipments"] = g["delivered_shipments"] + g["rto_shipments"]
    g["rto_rate"] = [(_rate(r, n)) for r, n in zip(g["rto_shipments"], g["resolved_shipments"])]
    g["delivery_rate"] = [(_rate(d, n)) for d, n in zip(g["delivered_shipments"], g["resolved_shipments"])]
    cis = [wilson(int(r), int(n)) for r, n in zip(g["rto_shipments"], g["resolved_shipments"])]
    g["ci_low"] = [c[0] for c in cis]
    g["ci_high"] = [c[1] for c in cis]
    g["sample_size_warning"] = ["" if n >= MIN_SAMPLE else LOW for n in g["resolved_shipments"]]
    order = keys + ["total_shipments", "resolved_shipments", "delivered_shipments", "rto_shipments",
                    "rto_rate", "delivery_rate", "ci_low", "ci_high", "sample_size_warning"]
    return g[order]


def cod_vs_prepaid(df: pd.DataFrame) -> tuple[pd.DataFrame, int]:
    a = analysed(df)
    missing = int((a["in_resolved"] & a["payment_mode"].isna()).sum())
    return group_rates(df, ["payment_mode"]), missing


def _split_rate(df: pd.DataFrame, key: str, mode: str) -> pd.DataFrame:
    sub = df[df["payment_mode"] == mode]
    g = group_rates(sub, [key])[[key, "resolved_shipments", "rto_rate"]]
    return g.rename(columns={"resolved_shipments": f"{mode.lower()}_resolved", "rto_rate": f"{mode.lower()}_rto_rate"})


def courier_performance(df: pd.DataFrame) -> pd.DataFrame:
    base = group_rates(df, ["courier_name"])
    if base.empty:
        return base
    for mode in ("COD", "PREPAID"):
        base = base.merge(_split_rate(df, "courier_name", mode), on="courier_name", how="left")
    a = analysed(df).dropna(subset=["courier_name"])
    rto = a[a["in_resolved"] & (a["final_status"] == "RTO")]
    extra = a.groupby("courier_name").agg(
        average_order_value=("order_value", "mean"),
        recorded_forward_charges=("forward_shipping_charge", lambda s: s.sum(min_count=1)),
        forward_charge_rows=("forward_shipping_charge", "count"),
    ).reset_index()
    ret = rto.groupby("courier_name").agg(
        recorded_return_charges=("return_shipping_charge", lambda s: s.sum(min_count=1)),
        return_charge_rows=("return_shipping_charge", "count"),
    ).reset_index()
    out = base.merge(extra, on="courier_name", how="left").merge(ret, on="courier_name", how="left")
    out["return_charge_rows"] = out["return_charge_rows"].fillna(0).astype(int)
    return out.sort_values("total_shipments", ascending=False).reset_index(drop=True)


def _distribution(s: pd.Series) -> str:
    vc = s.value_counts()
    tot = vc.sum()
    return ", ".join(f"{k} {v / tot:.0%}" for k, v in vc.head(4).items())


def pincode_performance(df: pd.DataFrame) -> pd.DataFrame:
    base = group_rates(df, ["destination_pincode"])
    if base.empty:
        return base
    for mode in ("COD", "PREPAID"):
        base = base.merge(_split_rate(df, "destination_pincode", mode), on="destination_pincode", how="left")
    a = analysed(df).dropna(subset=["destination_pincode", "courier_name"])
    dist = a.groupby("destination_pincode")["courier_name"].apply(_distribution).rename("courier_distribution")
    out = base.merge(dist.reset_index(), on="destination_pincode", how="left")
    return out.sort_values(["rto_shipments", "resolved_shipments"], ascending=False).reset_index(drop=True)


def courier_pincode(df: pd.DataFrame) -> pd.DataFrame:
    keys = ["courier_name", "destination_pincode", "payment_mode"]
    g = group_rates(df, keys)
    if g.empty:
        g["available_rto_cost"] = []
        return g
    a = analysed(df).dropna(subset=keys)
    rto = a[a["in_resolved"] & (a["final_status"] == "RTO")]
    cost = rto.groupby(keys)["return_shipping_charge"].sum(min_count=1).rename("available_rto_cost").reset_index()
    g = g.merge(cost, on=keys, how="left")
    cols = keys + ["resolved_shipments", "delivered_shipments", "rto_shipments", "rto_rate", "ci_low", "ci_high",
                   "available_rto_cost", "sample_size_warning", "total_shipments"]
    return g[cols].sort_values(["rto_shipments", "resolved_shipments"], ascending=False).reset_index(drop=True)


def exclusions(df: pd.DataFrame) -> dict:
    """Resolved shipments left out of each breakdown because a key field is missing or invalid."""
    r = analysed(df)
    r = r[r["in_resolved"]]
    return {
        "missing_payment_mode": int(r["payment_mode"].isna().sum()),
        "missing_courier": int(r["courier_name"].isna().sum()),
        "missing_or_invalid_pincode": int(r["destination_pincode"].isna().sum()),
    }
