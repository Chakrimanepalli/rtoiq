<!-- REQUIRES LEGAL REVIEW -->
> **DRAFT — pending review by qualified Indian legal counsel. This text is not legal advice.**

# Privacy Policy & Data Protection Notice

**Effective Version:** 2026-11-21
**Product:** RTOIQ (`https://www.rtoiq.com`)
**Service Operator:** Independent Product Operator of RTOIQ (`privacy@rtoiq.com`, pending formal corporate entity registration before commercial rollout)
**Legal Review Status:** Public-test draft pending qualified legal counsel review.

## 1. Roles & Scope

Under applicable data protection laws—including India's **Digital Personal Data Protection (DPDP) Act, 2023**, **EU/UK GDPR**, and similar privacy regimes:

- **Operator Account Data:** The operator of RTOIQ (`rtoiq.com`) acts as the **Data Fiduciary / Data Controller** for signed-in operator account records.
- **Uploaded / Synced Order Data:** You act as the **Data Fiduciary / Data Controller** for any order records you upload or sync. **Because this is a free public test version, please use sample or anonymised data and do not upload real customer personal data.**

## 2. Categories of Data Stored & Processed

1. **Operator Account Data:** Email address, display name, organization role (`OWNER`, `ADMIN`, `ANALYST`, `VIEWER`), session revocation timestamp, and terms acceptance version/timestamp.
2. **Organization & Connector Configuration:** Workspace names, currency preferences, threshold settings, scoped API key SHA-256 hashes, and optional AES-256-GCM encrypted storefront tokens/webhook secrets configured by an administrator.
3. **Order, Backup & Review Records (If Uploaded/Synced):** Order ID, order date, customer ID, phone digits, shipping address, postal/pincode zone, payment mode (`COD` / `PREPAID`), order value, fulfillment/RTO outcome, return reasons, manual reviews, and optional encrypted workspace backups.
4. **Operational Logs:** Request metadata, rate-limit counters, and audit logs. Server logs run through an automatic scrubber to redact authorization tokens, API keys, emails, phone numbers, and street addresses.

## 3. Purpose Limitation & Advisory Outputs

- Risk scores (`0–100`) and RTO indicators (`2–98`) are **rule-based operational decision-support outputs**, never guarantees or automated legal determinations.
- RTOIQ uses **strictly essential browser storage only** (Firebase authentication state and local UI preferences). We do not embed third-party ad trackers.

## 4. Storage Security & Subprocessors

- Stored storefront credentials, webhook secrets, and workspace backups are encrypted with **AES-256-GCM** using versioned server keys when saved to the backend.
- Multi-tenant access checks isolate organizations via verified Firebase Auth JWT tokens, server-side RBAC, and PostgreSQL Row-Level Security (`app.current_tenant_id`) when connected to PostgreSQL.
- Infrastructure providers used to operate `rtoiq.com` include **Vercel** (web and serverless API hosting), **Google Firebase** (Authentication, optional App Check, and Cloud Firestore), **PostgreSQL** (tenant persistence and backups), and optional **Resend / SMTP** (if alert email dispatch is configured).

## 5. Retention Periods, Export & Account Deletion

Default maximum retention caps in free open-access testing:
- **Order Index & Audit Logs:** Up to **90 days** (adjustable downward in **Settings**).
- **Webhook Events & Encrypted Backups:** Up to **30 days** (or earlier backup expiry).
- **Automated Purge:** A scheduled daily maintenance job (`/api/cron/retention-purge`) deletes expired operational records and hard-purges accounts past the deletion grace window.

You may exercise your data rights directly or by email:
- **Export (`GET /api/account/export`):** Download a `.zip` archive (`account.json` + CSVs) of your profile, workspaces, orders, reviews, and audit logs from **Account / Settings**.
- **Delete (`DELETE /api/account`):** Immediately revokes sessions and API keys, wipes stored integration secrets, removes backups, pseudonymizes your user email/name, and schedules permanent database & Firestore deletion after a **30-day soft-delete window** (solo owners of organizations must remove or transfer ownership from other active team members first).

For privacy or erasure requests, email `privacy@rtoiq.com` or visit `/contact`.
