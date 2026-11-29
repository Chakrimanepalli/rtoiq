<!-- REQUIRES LEGAL REVIEW -->
# RTOIQ Data Retention & Erasure Policy

This document defines the technical retention schedule enforced by RTOIQ's PostgreSQL store, encrypted backup snapshots, Firebase/Firestore workspace sync, and the automated nightly purge worker (`server/jobs/dataRetentionPurge.ts`).

## 1. Per-Plan Retention Matrix

Organizations may configure shorter retention intervals in **Settings -> Data Retention**, up to the maximum ceiling of their active subscription tier:

| Data Category | Free | Pro | Business | Enterprise |
|---|---|---|---|---|
| **Order & Risk Index Records** (`risk_index_orders`, `orders`) | Up to 90 days | Up to 365 days | Up to 730 days (2 yrs) | Up to 1,825 days (5 yrs) |
| **Security & Operator Audit Logs** (`audit_logs`) | Up to 90 days | Up to 365 days | Up to 1,095 days (3 yrs) | Up to 2,555 days (7 yrs) |
| **Raw Webhook Payloads** (`webhook_events`) | Up to 30 days | Up to 90 days | Up to 180 days | Up to 365 days |
| **Encrypted Workspace Backups** (`backups`) | Up to 30 days | Up to 90 days | Up to 180 days | Up to 365 days |

If an organization downgrades from a higher tier to Free or Pro, the nightly purge worker enforces the lower ceiling on the next scheduled sweep (`runDataRetentionPurge`).

## 2. DPDP / GDPR Account Deletion Lifecycle (30-Day Grace Window)

When an authenticated user triggers `DELETE /api/account`:

1. **Multi-Member Ownership Guard**: If the user is the sole active `OWNER` of an organization that has other active team members, deletion is blocked with `409 ACCOUNT_DELETION_BLOCKED` until ownership is transferred.
2. **Immediate Revocation & Secret Wipe (Day 0)**:
   - User sessions are invalidated (`revoked_before = NOW()`, `disabled_at = NOW()`).
   - Account email and display name are immediately pseudonymized (`deleted+<id>@redacted.invalid`).
   - All tenant memberships are marked `REVOKED`.
   - For solo-owned organizations: API keys are revoked, connector credentials and webhook secrets are wiped, active encrypted backups are marked deleted, and `deleted_at = NOW()` + `deletion_scheduled_for = NOW() + 30 days` are recorded.
   - Client-initiated deletion removes the user's Firestore documents (`orders`, `reviews`, `notifications`, `imports`, `team_members`, `mail_configs`, `playbook_configs`, `users/{uid}`) and deletes the Firebase Auth credential.
3. **Permanent Hard Purge (Day 30+)**:
   - After `deletion_scheduled_for <= NOW()`, the nightly purge worker (`tsx server/jobs/dataRetentionPurge.ts`) permanently deletes rows across `risk_index_orders`, `reviews`, `integrations`, `webhook_events`, `backups`, `tenant_api_keys`, `workspaces`, `tenant_invitations`, `tenant_members`, `usage_records`, `subscriptions`, `audit_logs`, `email_deliveries`, `tenants`, and `users`, plus invokes Firestore cleanup when Firebase Admin service account access is configured.

## 3. Statutory Tax Record Exception (GST Invoices & Credit Notes)

Under Section 36 of the Indian Central Goods and Services Tax (CGST) Act, 2017, registered suppliers must retain tax invoices, credit notes, and debit notes for **at least 72 months from the due date of furnishing the annual return** (effectively **8 years** from the end of the financial year).

Accordingly, `public.invoices` rows (`INVOICE` and `CREDIT_NOTE`) and their associated PDF archives are detached (`tenant_id = NULL` on organization hard-purge) and retained strictly for statutory tax accounting for 8 years, never purged by the 30-day operational account erasure sweep.

## 4. Running the Nightly Purge Job

Execute the idempotent retention sweep daily from cron / scheduled container job:

```bash
npx tsx server/jobs/dataRetentionPurge.ts
```

Exit code `0` confirms successful execution and prints structured counts (`expiredBackupsPurged`, `expiredWebhooksPurged`, `expiredOrdersPurged`, `expiredAuditLogsPurged`, `hardDeletedUsers`, `hardDeletedTenants`, `firestoreUsersErased`).
