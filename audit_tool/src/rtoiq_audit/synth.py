"""Deterministic synthetic shipment data for development and the demo report. No real merchant data.

Planted patterns (used by tests to check the tool finds them):
  * "Courier Beta" COD shipments to pincodes in PLANTED_PINCODES return at ~45%, vs ~20% for other couriers.
  * "Courier Gamma" RTO shipments record 0 delivery attempts ~40% of the time, vs ~5% for others.
Couriers and the merchant are fictional. Pincodes are random 6-digit values in valid format.
"""
from __future__ import annotations

import csv
from datetime import datetime, timedelta

import numpy as np

COURIERS = ["Courier Alpha", "Courier Beta", "Courier Gamma"]
PLANTED_PINCODES = ["411001", "411002", "411003", "411004"]
HEADERS = ["AWB Code", "Shipped Date", "Courier Company", "Service", "Pickup Pincode", "Customer Pincode",
           "Payment Method", "Order Total", "Status", "Freight Total", "RTO Charges", "COD Charges",
           "Attempts", "First Attempt Date", "Last Attempt Date", "NDR Reason", "Delivered Date", "RTO Date"]


def generate(n: int = 5000, seed: int = 7, messy: bool = True) -> list[list[str]]:
    rng = np.random.default_rng(seed)
    other_pins = [str(p) for p in rng.choice(np.arange(110001, 860000), size=36, replace=False)]
    pins = PLANTED_PINCODES + other_pins
    pin_w = np.array([4.0] * len(PLANTED_PINCODES) + [1.0] * len(other_pins))
    pin_w /= pin_w.sum()
    start = datetime(2026, 8, 1)
    rows = []
    reasons = ["Customer not available", "Customer refused delivery", "Incomplete address",
               "Cash not ready", "Door locked"]
    for i in range(n):
        courier = rng.choice(COURIERS, p=[0.45, 0.35, 0.20])
        pin = str(rng.choice(pins, p=pin_w))
        cod = rng.random() < 0.6
        value = int(rng.choice([599, 799, 999, 1299, 1599, 1999]))
        shipped = start + timedelta(days=int(rng.integers(0, 90)), hours=int(rng.integers(9, 19)))
        u = rng.random()
        if u < 0.04:
            status = "In Transit"
        elif u < 0.07:
            status = "Cancelled"
        else:
            if cod:
                p_rto = 0.45 if (courier == "Courier Beta" and pin in PLANTED_PINCODES) else 0.20
            else:
                p_rto = 0.06
            status = "RTO Delivered" if rng.random() < p_rto else "Delivered"
        freight = round(float(rng.uniform(55, 95)), 2)
        rto_charge = round(freight * 0.9, 2) if status == "RTO Delivered" else ""
        cod_charge = round(max(30.0, value * 0.02), 2) if (cod and status == "Delivered") else ""
        attempts, fa, la, reason, delivered, rto_at = "", "", "", "", "", ""
        if status in ("Delivered", "RTO Delivered"):
            if status == "Delivered":
                k = int(rng.choice([1, 1, 1, 2, 3]))
            else:
                zero_p = 0.40 if courier == "Courier Gamma" else 0.05
                k = 0 if rng.random() < zero_p else int(rng.choice([1, 2, 3]))
                reason = str(rng.choice(reasons))
            attempts = str(k)
            if k >= 1:
                first = shipped + timedelta(days=int(rng.integers(2, 5)), hours=int(rng.integers(0, 6)))
                last = first + timedelta(days=k - 1, hours=int(rng.integers(1, 4)) if k > 1 else 0)
                fa, la = first.strftime("%d/%m/%Y %H:%M"), last.strftime("%d/%m/%Y %H:%M")
                end = last + timedelta(hours=2)
            else:
                end = shipped + timedelta(days=4)
            if status == "Delivered":
                delivered = end.strftime("%d/%m/%Y %H:%M")
            else:
                rto_at = (end + timedelta(days=int(rng.integers(3, 8)))).strftime("%d/%m/%Y %H:%M")
        rows.append([f"SYN{i + 1:06d}", shipped.strftime("%d/%m/%Y"), courier,
                     str(rng.choice(["Surface", "Air"], p=[0.8, 0.2])), "560034", pin,
                     "COD" if cod else "Prepaid", f"₹{value:,}", status, f"{freight}", f"{rto_charge}",
                     f"{cod_charge}", attempts, fa, la, reason, delivered, rto_at])
    if messy:
        rows.append(list(rows[10]))                       # exact duplicate
        dup = list(rows[20]); dup[7] = "₹9,999"; rows.append(dup)  # same AWB, different value
        rows[30][5] = "4110"                              # invalid pincode
        rows[40][1] = "31/02/2026"                        # invalid date
        rows[50][8] = "Shipment Held"                     # unknown status
        rows[60][9] = "-45"                               # negative charge
        rows[70][2] = ""                                  # missing courier
        rows[80][6] = "Wallet"                            # unmapped payment
    return rows


def write_csv(path: str, n: int = 5000, seed: int = 7, messy: bool = True) -> str:
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(HEADERS)
        w.writerows(generate(n, seed, messy))
    return path
