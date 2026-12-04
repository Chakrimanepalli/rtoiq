"""Expected values below were counted by hand from fixtures/small.csv (see comments), not produced by the tool."""
import os

import pytest

from rtoiq_audit import costs, metrics
from rtoiq_audit.ingest import load_records
from rtoiq_audit.validate import validate_records

FIX = os.path.join(os.path.dirname(__file__), "fixtures", "small.csv")


@pytest.fixture(scope="module")
def data():
    recs, _ = load_records([FIX], None)
    return validate_records(recs, None)


def test_validation_report(data):
    _, rep = data
    assert rep["total_rows"] == 20
    assert rep["duplicate_rows"] == 2          # row 13 exact copy of S11, row 14 S11 with value 950
    assert rep["excluded_rows"] == 2
    assert rep["analysed_rows"] == 18
    assert rep["valid_rows"] == 11             # 20 rows minus 9 rows with an issue
    assert rep["invalid_rows"] == 7            # S14..S20, one V_ issue each
    assert rep["unresolved_shipments"] == 2    # S9 pending, S17 unknown
    assert rep["cancelled_shipments"] == 1     # S10
    assert rep["status_conflicts"] == 1        # S20: RTO with delivered date
    assert rep["issue_counts"] == {
        "D_DUP_ID": 1, "D_DUP_ROW": 1, "V_COURIER_MISSING": 1, "V_DATE": 1, "V_NEG_CHARGE": 1,
        "V_PAYMENT": 1, "V_PINCODE": 1, "V_STATUS_CONFLICT": 1, "V_STATUS_UNKNOWN": 1,
    }


def test_no_row_dropped(data):
    df, _ = data
    assert len(df) == 20
    assert list(df["source_row"]) == list(range(2, 22))


def test_summary(data):
    s = metrics.summary(data[0])
    # Delivered: S1 S4 S5 S6 S8 S11 S15 S16 S18 S19 = 10; RTO: S2 S3 S7 S14 = 4 (S20 conflict excluded)
    assert (s["delivered"], s["rto"], s["resolved"]) == (10, 4, 14)
    assert (s["pending"], s["cancelled"], s["unknown"], s["status_conflicts"]) == (1, 1, 1, 1)
    assert s["excluded_from_denominator"] == 4
    assert s["rto_rate"] == pytest.approx(4 / 14)
    assert s["delivery_rate"] == pytest.approx(10 / 14)


def test_cod_vs_prepaid(data):
    pay, missing = metrics.cod_vs_prepaid(data[0])
    p = pay.set_index("payment_mode")
    # COD resolved: S1 S2 S3 S5 S6 S7 S11 S14 S15 S18 S19 = 11, RTO 4
    assert p.loc["COD", "resolved_shipments"] == 11 and p.loc["COD", "rto_shipments"] == 4
    assert p.loc["COD", "rto_rate"] == pytest.approx(4 / 11)
    # Prepaid: S4 S8, no RTO
    assert p.loc["PREPAID", "resolved_shipments"] == 2 and p.loc["PREPAID", "rto_shipments"] == 0
    assert missing == 1  # S16 Wallet
    assert p.loc["COD", "sample_size_warning"] == metrics.LOW


def test_courier(data):
    c = metrics.courier_performance(data[0]).set_index("courier_name")
    assert set(c.index) == {"Alpha Express", "Beta Logistics", "Gamma Couriers"}  # case normalised
    a = c.loc["Alpha Express"]
    # Alpha rows: S1 S2 S3 S4 S9 S10 S16 S17 S18 S19 S20 = 11; resolved S1 S2 S3 S4 S16 S18 S19 = 7; RTO 2
    assert (a["total_shipments"], a["resolved_shipments"], a["rto_shipments"]) == (11, 7, 2)
    assert a["cod_rto_rate"] == pytest.approx(2 / 5) and a["cod_resolved"] == 5
    assert a["prepaid_rto_rate"] == 0 and a["prepaid_resolved"] == 1
    assert a["recorded_return_charges"] == 45 and a["return_charge_rows"] == 1
    b = c.loc["Beta Logistics"]
    assert (b["total_shipments"], b["resolved_shipments"], b["rto_shipments"]) == (5, 5, 1)
    assert b["cod_rto_rate"] == pytest.approx(1 / 4)
    assert metrics.exclusions(data[0])["missing_courier"] == 1  # S15


def test_pincode(data):
    p = metrics.pincode_performance(data[0]).set_index("destination_pincode")
    assert set(p.index) == {"110001", "560001"}  # S14 '12345' invalid
    assert (p.loc["110001", "resolved_shipments"], p.loc["110001", "rto_shipments"]) == (9, 2)
    assert (p.loc["560001", "resolved_shipments"], p.loc["560001", "rto_shipments"]) == (4, 1)


def test_courier_pincode(data):
    cp = metrics.courier_pincode(data[0]).set_index(["courier_name", "destination_pincode", "payment_mode"])
    r = cp.loc[("Alpha Express", "110001", "COD")]
    # S1 D, S2 R, S3 R, S18 D, S19 D
    assert (r["resolved_shipments"], r["delivered_shipments"], r["rto_shipments"]) == (5, 3, 2)
    assert r["available_rto_cost"] == 45  # S2 only; S3 has no recorded return charge
    assert r["sample_size_warning"] == "LOW SAMPLE SIZE"


def test_wilson_reference_value():
    lo, hi = metrics.wilson(4, 11)  # hand-computed: 0.1517 – 0.6462
    assert lo == pytest.approx(0.15166, abs=1e-4) and hi == pytest.approx(0.64620, abs=1e-4)
    assert metrics.wilson(0, 0) == (None, None)


def test_recorded_costs(data):
    rec = costs.cost_analysis(data[0])["recorded"]
    assert rec["forward_freight_all_shipments"] == 305     # 50+50+50+60+55+40; S18 negative blanked
    assert rec["forward_freight_on_rto"] == 140            # S2 50 + S3 50 + S7 40
    assert rec["return_freight_on_rto"] == 80              # S2 45 + S7 35
    assert rec["cod_charges_all_shipments"] == 50          # S1 20 + S5 30
    assert rec["rto_rows_with_return_charge"] == 2 and rec["rto_shipments"] == 4
    assert rec["total_recorded_rto_related"] == 220


def test_estimates_need_approval(tmp_path, data):
    p = tmp_path / "a.yaml"
    p.write_text("return_shipping_charge_per_rto: 80\napproved_by: ''\napproved_on: ''\n")
    est = costs.cost_analysis(data[0], costs.load_assumptions(str(p)))["estimated"]
    assert est["applied"] is False and "approved_by" in est["reason"]
    p.write_text("return_shipping_charge_per_rto: 80\napproved_by: Founder\napproved_on: 2026-12-01\n")
    est = costs.cost_analysis(data[0], costs.load_assumptions(str(p)))["estimated"]
    assert est["applied"] is True
    assert est["lines"][0]["rto_rows_missing_recorded_value"] == 2  # S3, S14
    assert est["total_estimated"] == 160
