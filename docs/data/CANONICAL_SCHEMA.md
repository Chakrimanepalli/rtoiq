# Canonical Shipment Schema (audit standard v1)

One row = one forward shipment. Every field is optional at ingestion; each analysis declares the fields it needs and is skipped (with a note in the report) if they are missing. Missing values stay missing. Nothing is filled in or guessed.

| Field | Type | Allowed values / format | Needed by |
|---|---|---|---|
| shipment_id | string | Anonymous, unique per shipment | Duplicates, counts (all) |
| shipment_date | date | ISO `YYYY-MM-DD` after parsing | Period, trends |
| order_date | date | ISO | Order-to-ship timing |
| delivery_date | date | ISO | Timing checks |
| courier_name | string | Normalised name (see mapping guide) | Courier, courier × pincode |
| courier_service | string | e.g. Surface, Air, Express | Courier detail |
| origin_pincode | string(6) | `^[1-9][0-9]{5}$` | Lane analysis |
| destination_pincode | string(6) | `^[1-9][0-9]{5}$` | Pincode, courier × pincode |
| payment_mode | enum | `COD`, `PREPAID` | COD vs prepaid, all comparisons |
| order_value | decimal ₹ | ≥ 0 | AOV, exposure |
| final_status | enum | `DELIVERED`, `RTO`, `PENDING`, `CANCELLED`, `LOST_DAMAGED`, `UNKNOWN` | All rates |
| forward_shipping_charge | decimal ₹ | ≥ 0 | Recorded cost |
| return_shipping_charge | decimal ₹ | ≥ 0 | Recorded RTO cost |
| cod_charge | decimal ₹ | ≥ 0 | Recorded cost |
| packaging_cost | decimal ₹ | ≥ 0, merchant-verified | Recorded cost |
| other_verified_cost | decimal ₹ | ≥ 0, merchant-verified | Recorded cost |
| ndr_status | string | Raw NDR text, normalised to upper case | NDR review |
| attempt_count | integer | ≥ 0 | NDR review |
| first_attempt_at | datetime | ISO | NDR review |
| last_attempt_at | datetime | ISO, ≥ first_attempt_at | NDR review |
| failure_reason | string | Raw reason; grouped into reason categories | NDR review |
| delivered_at | datetime | ISO | Status consistency |
| rto_at | datetime | ISO | Status consistency |
| sku | string | | Product breakdown |
| quantity | integer | ≥ 1 | Product breakdown |

## Status rules
- **Resolved = DELIVERED + RTO.** All rates use resolved shipments as the denominator. PENDING, CANCELLED, LOST_DAMAGED and UNKNOWN are excluded from the denominator and reported as counts.
- RTO rate = RTO ÷ resolved. Delivery rate = DELIVERED ÷ resolved.
- Every table shows its denominator and exclusion count.

## Never accepted
Customer name, phone, email, street address. If a mapped file contains such a column, ingestion stops and the analyst must request a cleaned export.

## Storage layout (local only, git-ignored)
```
audit_tool/input/<merchant_id>/raw/          original files, never modified
audit_tool/input/<merchant_id>/mapping.yaml  original column -> canonical field
audit_tool/input/<merchant_id>/assumptions.yaml  merchant-approved cost assumptions
audit_tool/output/<merchant_id>/normalised.csv, validation_report.csv/.md, tables/, report.pdf
```
