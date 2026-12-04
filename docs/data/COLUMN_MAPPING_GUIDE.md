# Column Mapping Guide

Each merchant export has its own headers. The analyst records how each original column maps to a canonical field in `mapping.yaml`. The original file is never edited.

## Process
1. Read only the header row and 20 sample rows.
2. Check for personal data columns. If any exist, stop and request a cleaned export.
3. Map columns using the alias table below; confirm anything ambiguous with the merchant.
4. Map raw status, payment and courier values to canonical values (value maps).
5. Save `mapping.yaml`; the validation report lists every unmapped column and unmapped value.

## Common header aliases (starting list; extend per export)
| Canonical | Typical export headers |
|---|---|
| shipment_id | AWB, AWB Code, Tracking ID, Waybill, Shipment ID (anonymised) |
| shipment_date | Shipped Date, Pickup Date, Manifest Date, Created At |
| order_date | Order Date, Channel Created At |
| courier_name | Courier, Courier Company, Carrier, Partner, Logistics Partner |
| courier_service | Service, Mode, Shipping Mode |
| destination_pincode | Pincode, Customer Pincode, Delivery Pincode, Zip |
| origin_pincode | Pickup Pincode, Warehouse Pincode |
| payment_mode | Payment Method, Payment Mode, COD/Prepaid |
| order_value | Order Total, Product Value, COD Amount (check: COD amount is 0 for prepaid) |
| final_status | Status, Current Status, Shipment Status |
| forward_shipping_charge | Freight, Forward Charges, Shipping Charges |
| return_shipping_charge | RTO Charges, Return Freight |
| cod_charge | COD Charges, COD Fee |
| attempt_count | Attempts, No. of Attempts, Delivery Attempts |
| first_attempt_at / last_attempt_at | First Attempt Date, Last Attempt Date, NDR Date |
| failure_reason | NDR Reason, Exception Reason, Remarks |
| delivered_at | Delivered Date |
| rto_at | RTO Initiated Date, RTO Delivered Date (note which one) |

## Status value map (example, confirm per export)
| Raw values | Canonical |
|---|---|
| Delivered | DELIVERED |
| RTO Delivered, RTO Initiated, RTO In Transit, Returned to Origin, RTO | RTO |
| In Transit, Out for Delivery, Pickup Scheduled, Shipped, NDR, Undelivered | PENDING |
| Cancelled, Canceled, Pickup Cancelled | CANCELLED |
| Lost, Damaged, Destroyed | LOST_DAMAGED |
| anything else | UNKNOWN (reported, not guessed) |

"RTO Initiated" counts as RTO only if the merchant confirms that is how they treat it; record the decision in `mapping.yaml`.

## Payment map
`COD`, `Cash on Delivery`, `cod` → COD. `Prepaid`, `PPD`, `Online`, `Razorpay`, `UPI` → PREPAID. Anything else → unmapped (reported).

## Courier name map
Normalise spelling and case only (e.g. `DELHIVERY SURFACE` → courier `Delhivery`, service `Surface`). Do not merge two different couriers. Keep the aggregator name separate from the courier if both appear.

## Example mapping.yaml
```yaml
merchant_id: M001
source_files: [shipments_sep_nov.csv]
date_format: dd/mm/yyyy
columns:
  AWB Code: shipment_id
  Shipped Date: shipment_date
  Courier Company: courier_name
  Customer Pincode: destination_pincode
  Payment Method: payment_mode
  Order Total: order_value
  Status: final_status
  Freight Total: forward_shipping_charge
  RTO Charges: return_shipping_charge
ignored_columns: [Channel, Weight]
status_map:
  "RTO Initiated": RTO   # confirmed with merchant on 2026-12-10
payment_map:
  "Online": PREPAID
```
