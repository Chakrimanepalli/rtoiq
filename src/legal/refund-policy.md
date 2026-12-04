<!-- REQUIRES LEGAL REVIEW -->
> **DRAFT — pending review by qualified Indian legal counsel. This text is not legal advice.**

# Workspace Access & Closure Policy

**Effective Version:** 2026-11-21
**Product:** RTOIQ (`https://www.rtoiq.com`)
**Legal Review Status:** Public-test draft pending qualified legal counsel review.

## 1. Free Public Test Access (No Payments)

RTOIQ (`rtoiq.com`) is currently offered **free of charge** as an evaluation and testing release with analytics, connectors, encrypted backups, team invites, and checkout rule APIs enabled under fair-use limits.

- No credit card, payment mandate, or recurring subscription is charged or required.
- The service is provided **"as is"** during testing without uptime guarantees. Please use sample or anonymised datasets rather than real buyer personal data.

## 2. Exporting Data & Closing Your Account

- **Export Before Deletion (`GET /api/account/export`):** Signed-in users can download a `.zip` bundle containing account profile data, workspaces, order indexes, reviews, and audit logs at any time.
- **Close Account (`DELETE /api/account`):** Operators can immediately revoke sessions, wipe integration credentials/backups, and schedule full account deletion (30-day soft-delete window before hard purge) from **Account -> Delete Account** or by emailing `privacy@rtoiq.com`.

## 3. Questions & Support

For questions about workspace limits or closure, email `support@rtoiq.com`.
