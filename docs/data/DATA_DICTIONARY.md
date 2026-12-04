# Data Dictionary — Derived Fields and Validation

## Derived fields
| Field | Definition |
|---|---|
| is_resolved | final_status in {DELIVERED, RTO} |
| is_rto | final_status = RTO |
| rto_rate | RTO ÷ resolved (shown with n) |
| delivery_rate | DELIVERED ÷ resolved |
| rto_rate_ci_low / high | 95% Wilson score interval for rto_rate (needs no SciPy) |
| sample_size_flag | `LOW SAMPLE SIZE` when resolved < 30 |
| recorded_rto_cost | sum of return_shipping_charge (+ forward and COD charges if the merchant confirms they are lost on RTO) on RTO rows, only where values exist |
| estimated_rto_cost | modelled amount using `assumptions.yaml`; always labelled ESTIMATED |
| cost_coverage | share of RTO rows with a recorded return charge |
| attempt_gap_hours | last_attempt_at − first_attempt_at |
| reason_category | failure_reason grouped (customer unavailable, address issue, refused, not attempted / other) |

## Validation checks (every row gets zero or more issue codes; nothing is silently dropped)
| Code | Check | Effect |
|---|---|---|
| E_EMPTY_FILE | File has no data rows | File rejected |
| E_NO_HEADER | Header missing or no mapped columns | File rejected |
| E_PII_COLUMN | Name/phone/email/address column present | File rejected; request cleaned export |
| D_DUP_ID | shipment_id seen before with different values | Keep first, report conflict |
| D_DUP_ROW | Exact duplicate row | Excluded, counted |
| V_ID_MISSING | No shipment id | Kept; cannot be checked for duplicates |
| V_DATE | Unparseable date | Field set empty; row kept, flagged |
| V_PINCODE | Pincode not 6 digits starting 1–9 | Excluded from pincode tables only |
| V_MONEY | Non-numeric amount | Field set empty; flagged |
| V_NEG_CHARGE | Negative charge | Field set empty; flagged |
| V_STATUS_UNKNOWN | Status not in status map | final_status = UNKNOWN; excluded from resolved |
| V_PAYMENT | Payment not mapped | Excluded from COD/prepaid splits |
| V_COURIER_MISSING | No courier name | Excluded from courier tables |
| V_STATUS_MISSING | No final status | UNKNOWN |
| V_ATTEMPT_COUNT | Attempt count not a whole number ≥ 0 | Field set empty; flagged |
| V_ATTEMPT_ORDER | last_attempt_at < first_attempt_at, or attempt after delivered/RTO | Flagged for NDR review |
| V_STATUS_CONFLICT | e.g. DELIVERED with rto_at, or RTO with delivered_at | Flagged; excluded from resolved until the analyst decides |
| I_UNRESOLVED | PENDING / LOST_DAMAGED / UNKNOWN | Counted, excluded from rates |
| I_CANCELLED | CANCELLED | Counted, excluded from rates |

## Validation report (per file)
Total rows · Valid rows · Invalid rows · Duplicate rows · Unresolved shipments · Cancelled · Excluded rows · Reasons for exclusion (count per code) · Unmapped columns · Unmapped values.
