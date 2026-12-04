"""Turn metrics into ranked, evidence-backed findings. Low-sample groups never become recommendations."""
from __future__ import annotations

import pandas as pd

from . import MIN_SAMPLE
from .metrics import group_rates, wilson

ACTIONABILITY = {"courier_pincode": 1.0, "courier": 0.9, "pincode": 0.8, "ndr": 0.7}
CONF_WEIGHT = {"HIGH": 1.0, "MEDIUM": 0.6}


def _pct(x):
    return f"{x:.1%}"


def _confidence(n1, n2, ci1, ci2):
    """Non-overlapping 95% intervals required. HIGH when both groups have >= 100 resolved."""
    if n1 < MIN_SAMPLE or n2 < MIN_SAMPLE:
        return None
    if ci1[0] <= ci2[1]:
        return None
    return "HIGH" if min(n1, n2) >= 100 else "MEDIUM"


def _avg_return_cost(df) -> tuple[float | None, int]:
    a = df[~df["excluded"] & df["in_resolved"] & (df["final_status"] == "RTO")]
    v = a["return_shipping_charge"].dropna()
    return (float(v.mean()) if len(v) else None), int(len(v))


def _exposure(excess, avg_cost, n_cost):
    if avg_cost is None:
        return f"~{excess:.0f} more RTO shipments than the comparison rate; no recorded return charges to value them."
    return (f"~{excess:.0f} excess RTO shipments × ₹{avg_cost:,.0f} average recorded return charge "
            f"(from {n_cost} RTO rows) ≈ ₹{excess * avg_cost:,.0f} in return freight over the period.")


def _make(kind, finding, evidence, n, calc, conf, excess, avg_cost, n_cost, action, validation, courier=None, pincode=None):
    return {
        "kind": kind, "courier": courier, "pincode": pincode, "finding": finding, "evidence": evidence, "sample_size": n, "calculation": calc,
        "confidence": conf, "excess_rto": excess,
        "exposure_inr": (excess * avg_cost) if avg_cost is not None else None,
        "potential_exposure": _exposure(excess, avg_cost, n_cost),
        "suggested_action": action, "validation_needed": validation,
        "score": excess * CONF_WEIGHT[conf] * ACTIONABILITY[kind],
    }


def courier_pincode_findings(df, avg_cost, n_cost):
    out = []
    g = group_rates(df, ["courier_name", "destination_pincode", "payment_mode"])
    for (pin, mode), grp in g.groupby(["destination_pincode", "payment_mode"]):
        if grp["courier_name"].nunique() < 2:
            continue
        for _, row in grp.iterrows():
            others = grp[grp["courier_name"] != row["courier_name"]]
            n2, k2 = int(others["resolved_shipments"].sum()), int(others["rto_shipments"].sum())
            n1, k1 = int(row["resolved_shipments"]), int(row["rto_shipments"])
            if not n1 or not n2:
                continue
            ci1, ci2 = (row["ci_low"], row["ci_high"]), wilson(k2, n2)
            conf = _confidence(n1, n2, ci1, ci2)
            if not conf:
                continue
            r1, r2 = k1 / n1, k2 / n2
            excess = (r1 - r2) * n1
            out.append(_make(
                "courier_pincode",
                f"{row['courier_name']} returned {mode} shipments to pincode {pin} at {_pct(r1)}, vs {_pct(r2)} for other couriers on the same pincode and payment mode.",
                f"{row['courier_name']}: {k1} RTO of {n1} resolved (95% CI {_pct(ci1[0])}–{_pct(ci1[1])}). "
                f"Other couriers: {k2} of {n2} (95% CI {_pct(ci2[0])}–{_pct(ci2[1])}).",
                n1 + n2, f"RTO rate = RTO ÷ (Delivered + RTO); excess = ({_pct(r1)} − {_pct(r2)}) × {n1}.",
                conf, excess, avg_cost, n_cost,
                f"Test routing a share of {mode} orders for {pin} to the better-performing courier and compare over the next 4–6 weeks.",
                "Confirm with the courier whether this pincode has known serviceability issues; check the result holds in the most recent month.",
                courier=row["courier_name"], pincode=pin,
            ))
    return out


def courier_findings(df, avg_cost, n_cost):
    out = []
    for mode in ("COD", "PREPAID"):
        g = group_rates(df[df["payment_mode"] == mode], ["courier_name"])
        if len(g) < 2:
            continue
        for _, row in g.iterrows():
            others = g[g["courier_name"] != row["courier_name"]]
            n1, k1 = int(row["resolved_shipments"]), int(row["rto_shipments"])
            n2, k2 = int(others["resolved_shipments"].sum()), int(others["rto_shipments"].sum())
            if not n1 or not n2:
                continue
            ci2 = wilson(k2, n2)
            conf = _confidence(n1, n2, (row["ci_low"], row["ci_high"]), ci2)
            if not conf:
                continue
            r1, r2 = k1 / n1, k2 / n2
            excess = (r1 - r2) * n1
            out.append(_make(
                "courier",
                f"{row['courier_name']} has a higher {mode} RTO rate overall: {_pct(r1)} vs {_pct(r2)} for the other couriers combined.",
                f"{k1} RTO of {n1} resolved {mode} shipments vs {k2} of {n2}.",
                n1 + n2, f"excess = ({_pct(r1)} − {_pct(r2)}) × {n1}. Pincode mix may differ between couriers.",
                conf, excess, avg_cost, n_cost,
                f"Review {row['courier_name']}'s {mode} allocation; start with the pincodes in the courier × pincode table.",
                "Check whether the courier serves a harder pincode mix (compare within pincodes before changing allocation).",
                courier=row["courier_name"],
            ))
    return out


def pincode_findings(df, avg_cost, n_cost):
    out = []
    cod = df[df["payment_mode"] == "COD"]
    g = group_rates(cod, ["destination_pincode"])
    tot_n, tot_k = int(g["resolved_shipments"].sum()), int(g["rto_shipments"].sum())
    for _, row in g.iterrows():
        n1, k1 = int(row["resolved_shipments"]), int(row["rto_shipments"])
        n2, k2 = tot_n - n1, tot_k - k1
        if not n1 or not n2:
            continue
        ci2 = wilson(k2, n2)
        conf = _confidence(n1, n2, (row["ci_low"], row["ci_high"]), ci2)
        if not conf:
            continue
        r1, r2 = k1 / n1, k2 / n2
        excess = (r1 - r2) * n1
        out.append(_make(
            "pincode",
            f"Pincode {row['destination_pincode']} has a COD RTO rate of {_pct(r1)}, vs {_pct(r2)} for all other pincodes.",
            f"{k1} RTO of {n1} resolved COD shipments (95% CI {_pct(row['ci_low'])}–{_pct(row['ci_high'])}).",
            n1 + n2, f"excess = ({_pct(r1)} − {_pct(r2)}) × {n1}.", conf, excess, avg_cost, n_cost,
            f"Consider testing order confirmation or a prepaid incentive for COD orders to {row['destination_pincode']}.",
            "Check whether one courier drives this (see courier × pincode table) before changing COD rules.",
            pincode=row["destination_pincode"],
        ))
    return out


def ndr_findings(ndr: dict, avg_cost, n_cost):
    out = []
    if not ndr.get("available") or ndr["by_courier"].empty:
        return out
    bc = ndr["by_courier"]
    for _, row in bc.iterrows():
        n1 = int(row["rto_with_attempt_count"])
        others = bc[bc["courier_name"] != row["courier_name"]]
        n2 = int(others["rto_with_attempt_count"].sum())
        k1, k2 = int(row["rto_zero_attempts"]), int(others["rto_zero_attempts"].sum())
        if not n1 or not n2:
            continue
        conf = _confidence(n1, n2, wilson(k1, n1), wilson(k2, n2))
        if not conf:
            continue
        excess = (k1 / n1 - k2 / n2) * n1
        out.append(_make(
            "ndr",
            f"{row['courier_name']}: {_pct(k1 / n1)} of RTO shipments show zero recorded delivery attempts, vs {_pct(k2 / n2)} for other couriers.",
            f"{k1} of {n1} RTO shipments with an attempt count recorded show 0 attempts.",
            n1 + n2, "share = RTO with attempt_count 0 ÷ RTO with attempt_count recorded.",
            conf, excess, avg_cost, n_cost,
            f"Ask {row['courier_name']} for attempt proof (call logs / GPS scans) on a sample of these shipments.",
            "This is an anomaly for review only. It may reflect how the courier reports attempts, not missed attempts.",
        ))
    return out


def rank_findings(df: pd.DataFrame, ndr: dict) -> list[dict]:
    avg_cost, n_cost = _avg_return_cost(df)
    all_f = (courier_pincode_findings(df, avg_cost, n_cost) + courier_findings(df, avg_cost, n_cost)
             + pincode_findings(df, avg_cost, n_cost) + ndr_findings(ndr, avg_cost, n_cost))
    all_f = [f for f in all_f if f["excess_rto"] > 0]
    return sorted(all_f, key=lambda f: f["score"], reverse=True)


def top_three(ranked: list[dict]) -> list[dict]:
    """Pick up to three findings that are not restatements of each other.

    A finding is skipped if it names the same courier (for courier and courier × pincode findings) or the
    same pincode as a finding already chosen.
    """
    chosen, couriers, pins = [], set(), set()
    for f in ranked:
        c, p = f.get("courier"), f.get("pincode")
        if (c and f["kind"] in ("courier", "courier_pincode") and c in couriers) or (p and p in pins):
            continue
        chosen.append(f)
        if c and f["kind"] in ("courier", "courier_pincode"):
            couriers.add(c)
        if p:
            pins.add(p)
        if len(chosen) == 3:
            break
    return chosen
