"""End-to-end checks on synthetic data with planted patterns (see rtoiq_audit/synth.py)."""
import os

import pytest
from pypdf import PdfReader

from rtoiq_audit import DISCLAIMER, SYNTHETIC_LABEL
from rtoiq_audit.findings import top_three
from rtoiq_audit.pipeline import analyse, write_outputs
from rtoiq_audit.report import SECTIONS, build_pdf, inr
from rtoiq_audit.synth import PLANTED_PINCODES, write_csv


@pytest.fixture(scope="module")
def result(tmp_path_factory):
    d = tmp_path_factory.mktemp("syn")
    return analyse([write_csv(str(d / "syn.csv"))]), d


def test_planted_courier_pincode_pattern_found(result):
    f = [x for x in result[0]["findings"] if x["kind"] == "courier_pincode"]
    assert f, "expected at least one courier × pincode finding"
    assert all(x["courier"] == "Courier Beta" and x["pincode"] in PLANTED_PINCODES for x in f)
    assert all("COD" in x["finding"] for x in f)


def test_planted_ndr_pattern_found(result):
    f = [x for x in result[0]["findings"] if x["kind"] == "ndr"]
    assert any("Courier Gamma" in x["finding"] for x in f)
    assert all("not missed attempts" in x["validation_needed"] or "anomaly" in x["validation_needed"] for x in f)


def test_no_low_sample_recommendation(result):
    for f in result[0]["findings"]:
        assert f["sample_size"] >= 60 and f["confidence"] in ("HIGH", "MEDIUM")


def test_messy_rows_reported(result):
    v = result[0]["validation"]
    assert v["total_rows"] == 5002 and v["duplicate_rows"] == 2
    for code in ("V_PINCODE", "V_DATE", "V_STATUS_UNKNOWN", "V_NEG_CHARGE", "V_COURIER_MISSING", "V_PAYMENT"):
        assert v["issue_counts"].get(code) == 1


def test_clean_data_has_no_findings_without_pattern(tmp_path):
    """A dataset where every courier/pincode has the same RTO probability should give few or no findings."""
    import numpy as np
    import csv
    rng = np.random.default_rng(1)
    p = tmp_path / "flat.csv"
    with open(p, "w", newline="") as f:
        w = csv.writer(f)
        w.writerow(["shipment_id", "courier_name", "destination_pincode", "payment_mode", "final_status"])
        for i in range(3000):
            w.writerow([i, rng.choice(["A", "B", "C"]), rng.choice(["110001", "110002", "110003"]), "COD",
                        "RTO" if rng.random() < 0.2 else "Delivered"])
    r = analyse([str(p)])
    assert len(r["findings"]) <= 1


def test_pdf_contents(result):
    r, d = result
    write_outputs(r, str(d / "out"))
    pdf = build_pdf(r, str(d / "out" / "report.pdf"), "Demo Brand (fictional)", synthetic=True)
    text = "\n".join(page.extract_text() for page in PdfReader(pdf).pages)
    flat = " ".join(text.split())
    for i, s in enumerate(SECTIONS, start=2):
        assert f"{i}. {s}" in flat, s
    assert " ".join(DISCLAIMER.split()) in flat
    assert SYNTHETIC_LABEL in flat
    assert len(top_three(r["findings"])) == 3
    assert os.path.exists(d / "out" / "tables" / "courier_pincode.csv")


def test_inr_format():
    assert inr(1234567) == "₹12,34,567"
    assert inr(100000) == "₹1,00,000"
    assert inr(999) == "₹999"
    assert inr(None) == "—"
