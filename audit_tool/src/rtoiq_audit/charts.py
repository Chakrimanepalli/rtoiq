"""Charts for the PDF. Neutral colours (no red/green verdicts); every bar is labelled with its sample size."""
from __future__ import annotations

import os

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt  # noqa: E402

NAVY, SLATE, LIGHT = "#1f3b57", "#8a99a8", "#d5dde5"
plt.rcParams.update({"font.family": "DejaVu Sans", "font.size": 9, "axes.spines.top": False,
                     "axes.spines.right": False, "axes.edgecolor": "#555555"})


def _save(fig, path):
    fig.tight_layout()
    fig.savefig(path, dpi=200)
    plt.close(fig)
    return path


def status_chart(summary: dict, path: str) -> str:
    labels = ["Delivered", "RTO", "Pending", "Cancelled", "Lost/dmg", "Unknown", "Conflict"]
    vals = [summary["delivered"], summary["rto"], summary["pending"], summary["cancelled"],
            summary["lost_damaged"], summary["unknown"], summary["status_conflicts"]]
    fig, ax = plt.subplots(figsize=(6.5, 2.6))
    bars = ax.bar(labels, vals, color=[NAVY, NAVY] + [SLATE] * 5)
    for b, v in zip(bars, vals):
        ax.text(b.get_x() + b.get_width() / 2, b.get_height(), f"{v:,}", ha="center", va="bottom", fontsize=8)
    ax.set_ylabel("Shipments")
    ax.set_title(f"Shipment outcomes (n = {summary['total_shipments']:,}; dark bars form the resolved denominator)",
                 fontsize=9)
    return _save(fig, path)


def courier_rate_chart(courier_df, path: str) -> str | None:
    if courier_df is None or courier_df.empty:
        return None
    d = courier_df.head(8)
    x = range(len(d))
    w = 0.38
    fig, ax = plt.subplots(figsize=(6.5, 2.9))
    for off, mode, col in ((-w / 2, "cod", NAVY), (w / 2, "prepaid", SLATE)):
        rates = d[f"{mode}_rto_rate"].fillna(0) * 100
        ns = d[f"{mode}_resolved"].fillna(0).astype(int)
        bars = ax.bar([i + off for i in x], rates, w, color=col, label=mode.upper())
        for b, r, n in zip(bars, rates, ns):
            ax.text(b.get_x() + b.get_width() / 2, b.get_height(), f"{r:.1f}%\nn={n:,}", ha="center",
                    va="bottom", fontsize=7)
    ax.set_xticks(list(x))
    ax.set_xticklabels(d["courier_name"], fontsize=8)
    ax.set_ylabel("RTO rate (% of resolved)")
    ax.set_ylim(0, max(5, float((d[["cod_rto_rate", "prepaid_rto_rate"]].max().max() or 0) * 100) * 1.35))
    ax.legend(frameon=False, fontsize=8)
    ax.set_title("RTO rate by courier, COD and prepaid shown separately", fontsize=9)
    return _save(fig, path)


def pincode_chart(pincode_df, path: str, top: int = 10) -> str | None:
    if pincode_df is None or pincode_df.empty:
        return None
    d = pincode_df[pincode_df["sample_size_warning"] == ""].sort_values("rto_shipments", ascending=False).head(top)
    if d.empty:
        return None
    d = d.iloc[::-1]
    fig, ax = plt.subplots(figsize=(6.5, 3.0))
    bars = ax.barh(d["destination_pincode"].astype(str), d["rto_shipments"], color=NAVY)
    for b, r, n in zip(bars, d["rto_rate"], d["resolved_shipments"]):
        ax.text(b.get_width(), b.get_y() + b.get_height() / 2, f"  {r:.1%} of n={n:,}", va="center", fontsize=7)
    ax.set_xlabel("RTO shipments")
    ax.set_title(f"Pincodes with the most RTO shipments (only pincodes with ≥30 resolved)", fontsize=9)
    ax.set_xlim(0, d["rto_shipments"].max() * 1.35)
    return _save(fig, path)


def make_all(result: dict, out_dir: str) -> dict:
    os.makedirs(out_dir, exist_ok=True)
    return {
        "status": status_chart(result["summary"], os.path.join(out_dir, "status.png")),
        "courier": courier_rate_chart(result["courier"], os.path.join(out_dir, "courier_rates.png")),
        "pincode": pincode_chart(result["pincode"], os.path.join(out_dir, "pincodes.png")),
    }
