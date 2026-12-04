<!-- REQUIRES LEGAL REVIEW -->
> **DRAFT — pending review by qualified Indian legal counsel. This text is not legal advice.**

# Data Processing Addendum (DPDP Act 2023 & GDPR)

**Effective Version:** 2026-11-21
**Product:** RTOIQ (`https://www.rtoiq.com`)
**Processor / Operator:** Independent Product Operator of RTOIQ (`privacy@rtoiq.com`)
**Legal Review Status:** Public-test draft pending qualified legal counsel review.

This Data Processing Addendum ("DPA") supplements the [Terms of Service](/terms) whenever you process personal data through RTOIQ (`rtoiq.com`). **During the current free public test phase, you are advised to use sample or anonymised data only.**

## 1. Nature & Purpose of Processing

RTOIQ processes uploaded or webhook-synced records solely to perform workspace actions initiated by your team:

1. Clean, deduplicate, and normalize CSV or storefront order datasets;
2. Compute customer/pincode heuristic indicators (`0–100`) and shared phone/address overlap diagnostics;
3. Evaluate rule-based COD checkout checks via `/api/risk/check` and send operator alerts to verified tenant team addresses.

## 2. Categories of Data & Retention

- **Data Subjects & Fields:** End-buyer order identifiers (`customer_id`), phone digits, shipping address lines, postal/pincode codes, order timestamps, payment modes, values, return reasons, and operator review labels. Payment card PAN/CVV and government ID numbers are not required and must not be uploaded.
- **Retention Schedule:** Active open-access retention defaults to **90 days** for order records and audit logs, and **30 days** for webhook events and encrypted backups (configurable downward in Settings), enforced by a daily scheduled purge job. Account deletion (`DELETE /api/account`) immediately revokes credentials/backups and completes hard erasure after a **30-day soft-delete grace window**.

## 3. Technical & Organizational Measures

- **Multi-Tenant Isolation:** Organization scope is enforced server-side from verified Firebase Auth memberships (`OWNER`, `ADMIN`, `ANALYST`, `VIEWER`) plus PostgreSQL Row-Level Security (`SET LOCAL app.current_tenant_id`) when PostgreSQL is attached.
- **Encryption & Redaction:** Integration secrets, webhook secrets, and server backups are encrypted at rest with **AES-256-GCM**; scoped API keys are hashed with SHA-256; logs scrub authorization headers, keys, buyer emails, phones, and addresses.
- **Bot & Abuse Mitigations:** App Check verification (when enabled), distributed rate limiting, strict SSRF/DNS validation on outbound storefront URLs, and recipient allowlisting on email alerts.
- **Data Subject Requests:** Supports self-service export (`GET /api/account/export`), immediate secret/backup wipe + scheduled erasure (`DELETE /api/account`), or manual requests sent to `privacy@rtoiq.com`.

## 4. Security Incidents

In the event of a confirmed breach affecting stored workspace data, the operator will make good-faith best efforts to notify affected account owners via email without undue delay (targeting notice within **72 hours** of confirmation) with known scope and remediation steps.

## 5. Infrastructure Subprocessors

| Subprocessor | Purpose | Region / Notes |
|---|---|---|
| **Vercel** | Web hosting & serverless API execution | Configured Vercel deployment region |
| **Google Firebase (Auth / App Check / Firestore)** | Authentication, bot protection, optional workspace sync | Project configured region |
| **PostgreSQL** | Primary tenant database, rate-limit store & encrypted backups | Managed Postgres region |
| **Resend / SMTP (When Configured)** | Outbound operator alert email dispatch | Configured mail provider region |
