import pytest

from rtoiq_audit.ingest import FileRejected, load_mapping, load_records, read_csv_file
from rtoiq_audit.validate import parse_datetime, parse_money, parse_pincode, validate_records


def _w(tmp_path, name, text):
    p = tmp_path / name
    p.write_text(text, encoding="utf-8")
    return str(p)


def test_empty_file(tmp_path):
    with pytest.raises(FileRejected) as e:
        read_csv_file(_w(tmp_path, "e.csv", ""))
    assert e.value.code == "E_EMPTY_FILE"


def test_header_only(tmp_path):
    with pytest.raises(FileRejected):
        read_csv_file(_w(tmp_path, "h.csv", "shipment_id,final_status\n"))


def test_no_mappable_columns(tmp_path):
    with pytest.raises(FileRejected) as e:
        load_records([_w(tmp_path, "x.csv", "foo,bar\n1,2\n")], None)
    assert e.value.code == "E_NO_HEADER"


@pytest.mark.parametrize("col", ["Customer Name", "Phone", "Email", "Shipping Address", "Mobile No"])
def test_pii_rejected(tmp_path, col):
    with pytest.raises(FileRejected) as e:
        load_records([_w(tmp_path, "p.csv", f"AWB,Status,{col}\n1,Delivered,x\n")], None)
    assert e.value.code == "E_PII_COLUMN"


def test_mapping_and_value_maps(tmp_path):
    m = _w(tmp_path, "m.yaml", "columns:\n  Tracking: shipment_id\n  State: final_status\n  Pay: payment_mode\n"
           "status_map:\n  'Handed back': RTO\npayment_map:\n  Wallet: PREPAID\n")
    f = _w(tmp_path, "d.csv", "Tracking,State,Pay\nA1,Handed back,Wallet\n")
    mp = load_mapping(m)
    recs, files = load_records([f], mp)
    df, _ = validate_records(recs, mp)
    assert df.loc[0, "final_status"] == "RTO" and df.loc[0, "payment_mode"] == "PREPAID"
    assert files[0]["unmapped_columns"] == []


def test_mapping_rejects_unknown_target(tmp_path):
    with pytest.raises(ValueError):
        load_mapping(_w(tmp_path, "m.yaml", "columns:\n  X: not_a_field\n"))


def test_parsers():
    assert parse_datetime("05/09/2026").month == 9                     # dd/mm default
    assert parse_datetime("05/09/2026", "mm/dd/yyyy").month == 5
    assert parse_datetime("2026-09-05 14:30").hour == 14
    assert parse_datetime("31/02/2026") is None
    assert parse_money("₹1,220") == (1220.0, True)
    assert parse_money("Rs. 99.50") == (99.5, True)
    assert parse_money("abc") == (None, False)
    assert parse_money("") == (None, True)
    assert parse_pincode("110001.0") == ("110001", True)
    assert parse_pincode("011001") == (None, False)


def test_attempt_sequence_flag(tmp_path):
    f = _w(tmp_path, "a.csv", "shipment_id,final_status,payment_mode,courier_name,attempt_count,first_attempt_at,last_attempt_at\n"
           "A,RTO,COD,X,2,2026-09-05 10:00,2026-09-04 10:00\nB,RTO,COD,X,1.5,,\n")
    recs, _ = load_records([f], None)
    df, _ = validate_records(recs, None)
    assert "V_ATTEMPT_ORDER" in df.loc[0, "issues"]
    assert "V_ATTEMPT_COUNT" in df.loc[1, "issues"]
