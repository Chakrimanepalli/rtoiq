# Merchant Data Request

> Operational draft for the RTOIQ pilot. Not legal advice. Have it reviewed by a lawyer before relying on it. RTOIQ makes no claim of DPDP Act compliance or any certification.

## What we ask for and why
| Field | Why it is needed | Required? |
|---|---|---|
| Anonymous shipment id | Count shipments, find duplicates | Yes |
| Shipment date | Define the 90-day window, trends | Yes |
| Courier name (and service) | Courier comparison | Yes |
| Destination pincode | Pincode and courier × pincode comparison | Yes |
| Payment mode (COD / prepaid) | Keep COD and prepaid separate | Yes |
| Final status | Delivered / RTO / pending / cancelled | Yes |
| Order value | Exposure and average order value | Recommended |
| Forward, return/RTO and COD charges | Recorded cost analysis | Optional |
| Packaging or other costs (merchant-confirmed) | Cost analysis | Optional |
| NDR status, attempt count, attempt dates, failure reason | NDR and attempt review | Optional |
| Delivered / RTO dates | Timing checks | Optional |
| Origin pincode, SKU, quantity | Extra breakdowns | Optional |

## What must be removed before sending
Customer names, phone numbers, email addresses, full or partial street addresses, real order ids or AWB numbers that could identify a person (replace with any running number), payment card or UPI details. RTOIQ does **not** need raw phone numbers.

## How to send
One file, shared only with the RTOIQ analyst's address. No group chats or public links.
