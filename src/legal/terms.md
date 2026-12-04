<!-- REQUIRES LEGAL REVIEW -->
> **DRAFT — pending review by qualified Indian legal counsel. This text is not legal advice.**

# Terms of Service

**Effective Version:** 2026-11-21
**Product:** RTOIQ (`https://www.rtoiq.com`)
**Service Operator:** Independent Product Operator of RTOIQ (`support@rtoiq.com` / `privacy@rtoiq.com`, pending corporate entity formalization prior to any commercial launch)
**Legal Review Status:** Public-test draft pending qualified legal counsel review.

## 1. Acceptance of Terms & Public-Test Notice

By registering an RTOIQ account, clicking to accept these Terms during signup, entering the workspace, or accessing our APIs (`/api/*`), you agree on behalf of yourself and your organization ("Merchant") to be bound by these Terms, the [Privacy Policy](/privacy), the [Workspace Access Policy](/refund-policy), and the [Data Processing Addendum](/dpa). Your acceptance timestamp and active terms version (`2026-11-21`) are recorded when you sign in.

- **Public-Test / Evaluation Software:** RTOIQ is currently provided as a **free public test version**. Please test with **sample or anonymised datasets** and avoid uploading live customer personal data during testing.
- **No Commercial Commitments:** Availability, storage durability guarantees, and uptime SLAs are not offered during this free testing phase.

## 2. Scope of Service & Decision-Support Disclaimer

RTOIQ provides CSV cleaning and conflict diagnostics, return and courier Return-to-Origin (RTO) analytics, identity-ring overlap detection, and pre-dispatch checkout rule evaluation for D2C e-commerce teams.

- **Decision Support Only (Not Guarantees):** All risk scores, heuristics, and checkout actions (`ALLOW_COD`, `VERIFY_WHATSAPP`, `REQUIRE_PREPAID`) are rule-based **decision-support indicators only**, not guarantees of delivery success, buyer intent, or fraud prevention.
- **Merchant Responsibility:** You remain solely responsible for order fulfillment, buyer communications, COD policies, legal notices, and ensuring you have a lawful basis for any data processed through the workspace.

## 3. Open-Access Fair-Use Caps & Rate Limits

- **Free Open Access:** RTOIQ currently operates at no charge with analytics workspaces, team seats, encrypted backups, webhooks, and checkout rule APIs enabled under fair-use caps.
- **Per-Tenant Safety Caps:** To prevent abuse in public open access, per-organization fair-use caps apply (`25,000` orders/month, `5` workspaces, `5` team seats, `5` active API keys, `20` encrypted backups/month up to `5 MiB` each, `15` outbound alert emails/day, `1,000` webhooks/day, and request rate limits across authentication, sync, export, and API routes).

## 4. Account Security & Acceptable Use

- Keep operator credentials, invitations, webhook secrets, and `X-Tenant-Api-Key` tokens confidential.
- Email alerts may only be sent to verified operator or team-member addresses belonging to your organization.
- Do not attempt cross-tenant access, SSRF probing against internal/private network addresses, automated scraping, DDoS scans, or bypassing App Check / signature verification.

## 5. Intellectual Property & Merchant Data Ownership

You retain **100% ownership** of all datasets, order ledgers, reviews, and exports you upload. RTOIQ retains all rights to its platform software, scoring engine, interface, and branding.

## 6. Disclaimer of Warranties, Liability & Governing Law

THE SERVICE IS PROVIDED **"AS IS"** AND **"AS AVAILABLE"** FOR TESTING AND EVALUATION PURPOSES, WITH ALL FAULTS AND WITHOUT WARRANTIES OF ANY KIND (EXPRESS OR IMPLIED, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, ACCURACY, OR NON-INFRINGEMENT). TO THE MAXIMUM EXTENT PERMITTED BY APPLICABLE LAW, THE OPERATOR SHALL NOT BE LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR DATA-LOSS DAMAGES ARISING FROM USE OF THIS TEST SERVICE. These Terms are governed by the laws of **India**, without prejudice to mandatory consumer/data protection laws applicable in your jurisdiction; formal registered legal-entity and court venue details must be populated prior to commercial billing launch.
