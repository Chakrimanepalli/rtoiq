"""Cost analysis. Recorded amounts come only from the data. Estimates use merchant-approved assumptions and are labelled."""
from __future__ import annotations

import yaml

from .metrics import analysed

ASSUMPTION_KEYS = {
    "forward_shipping_charge_per_rto": "forward_shipping_charge",
    "return_shipping_charge_per_rto": "return_shipping_charge",
    "packaging_cost_per_rto": "packaging_cost",
}


def load_assumptions(path: str | None) -> dict:
    """Assumptions are used only if approved_by and approved_on are filled in."""
    if not path:
        return {"usable": False, "reason": "no assumptions file", "values": {}}
    with open(path, encoding="utf-8") as f:
        raw = yaml.safe_load(f) or {}
    values = {k: float(raw[k]) for k in ASSUMPTION_KEYS if raw.get(k) not in (None, "")}
    if not raw.get("approved_by") or not raw.get("approved_on"):
        return {"usable": False, "reason": "approved_by / approved_on missing: assumptions not applied",
                "values": values}
    bad = [k for k, v in values.items() if v < 0]
    if bad:
        return {"usable": False, "reason": f"negative assumption values {bad}", "values": values}
    return {"usable": True, "reason": "", "values": values, "approved_by": str(raw["approved_by"]),
            "approved_on": str(raw["approved_on"]), "notes": str(raw.get("notes") or "")}


def _sum(s):
    v = s.sum(min_count=1)
    return None if v != v else float(v)  # NaN -> None


def cost_analysis(df, assumptions: dict | None = None) -> dict:
    a = analysed(df)
    rto = a[a["in_resolved"] & (a["final_status"] == "RTO")]
    n_rto = len(rto)
    recorded = {
        "forward_freight_all_shipments": _sum(a["forward_shipping_charge"]),
        "forward_freight_rows": int(a["forward_shipping_charge"].notna().sum()),
        "cod_charges_all_shipments": _sum(a["cod_charge"]),
        "cod_charge_rows": int(a["cod_charge"].notna().sum()),
        "forward_freight_on_rto": _sum(rto["forward_shipping_charge"]),
        "return_freight_on_rto": _sum(rto["return_shipping_charge"]),
        "cod_charges_on_rto": _sum(rto["cod_charge"]),
        "packaging_on_rto": _sum(rto["packaging_cost"]),
        "other_verified_on_rto": _sum(rto["other_verified_cost"]),
        "rto_shipments": n_rto,
        "rto_rows_with_return_charge": int(rto["return_shipping_charge"].notna().sum()),
        "rto_rows_with_forward_charge": int(rto["forward_shipping_charge"].notna().sum()),
    }
    parts = [recorded[k] for k in ("forward_freight_on_rto", "return_freight_on_rto", "cod_charges_on_rto",
                                   "packaging_on_rto", "other_verified_on_rto")]
    recorded["total_recorded_rto_related"] = sum(p for p in parts if p is not None) if any(
        p is not None for p in parts) else None
    recorded["return_charge_coverage"] = (recorded["rto_rows_with_return_charge"] / n_rto) if n_rto else None

    estimated = {"applied": False, "reason": "", "lines": [], "total_estimated": None}
    if assumptions and assumptions.get("usable"):
        lines = []
        for key, fld in ASSUMPTION_KEYS.items():
            if key in assumptions["values"]:
                missing = int(rto[fld].isna().sum())
                lines.append({"assumption": key, "per_rto_inr": assumptions["values"][key],
                              "rto_rows_missing_recorded_value": missing,
                              "estimated_inr": missing * assumptions["values"][key]})
        estimated = {"applied": True, "reason": "", "lines": lines,
                     "total_estimated": sum(l["estimated_inr"] for l in lines),
                     "approved_by": assumptions["approved_by"], "approved_on": assumptions["approved_on"]}
    elif assumptions:
        estimated["reason"] = assumptions.get("reason", "")
    else:
        estimated["reason"] = "no assumptions supplied"
    return {"recorded": recorded, "estimated": estimated}
