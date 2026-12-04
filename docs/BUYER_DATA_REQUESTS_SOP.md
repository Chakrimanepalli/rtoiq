# Buyer Data Access & Deletion SOP

Applies when an end-buyer (customer of a merchant) asks to see, correct or delete data. Draft for legal review.

## Principle
Merchants are Data Fiduciaries; RTOIQ is their processor. A buyer request normally goes to the **merchant**. RTOIQ acts on the merchant's written instruction and never discloses buyer data to the requester directly unless the merchant authorises it.

## Intake
1. Request arrives at support@/grievance contact or via the merchant.
2. Log it (date, requester, merchant, type: access / correction / erasure / grievance). Acknowledge within 2 working days.
3. If the requester contacts RTOIQ directly: reply that we process on behalf of the merchant, forward the request to the merchant's registered contact within 2 working days, and tell the requester we did so. Do not confirm whether data exists.

## Verification
- Merchant requests: must come from an OWNER/ADMIN of the tenant (check against the registered email; call back if in doubt).
- Buyer identity is the merchant's responsibility; require the merchant's confirmation that the requester is verified.

## Access
Merchant exports from the app (orders/customer data export or the backup export). Merchant sends to the buyer. Target: within 30 days of the merchant receiving the request (confirm timelines with counsel).

## Erasure
1. Merchant instruction received in writing.
2. Operator locates the buyer by phone hash or order ids within the one tenant only (never cross-tenant).
3. Delete or anonymise in `orders` (and linked `customers`, `customer_risk_profiles`, `risk_index_orders`); set `deleted_at` is not enough, hard-delete or overwrite encrypted fields.
4. Backups: data persists until the backup expires; record this and exclude the buyer from restores (see `DISASTER_RECOVERY.md`).
5. Retain only what law requires (e.g. GST invoices); tell the merchant what was kept and why.
6. Confirm to the merchant in writing; log completion date. Never store the buyer's raw identifiers in the log (use a reference id).

## Correction
Merchant edits the order in the app or sends corrected data; operator assists if asked.

## Account deletion (merchant)
Handled by the in-app account deletion flow; confirm it cascades to tenant data. `trial_claims` hashes remain (anti-abuse) and must be disclosed in the Privacy Policy.

## Records
Keep a request register (reference id, dates, outcome) for audit. Review quarterly.
