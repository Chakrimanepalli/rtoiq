# Legal Review Checklist (for an Indian technology/privacy lawyer)

Drafts in-app are **not legal advice** and have not been reviewed by counsel. Do not market as compliant until reviewed.

## Role framing
- [ ] Confirm roles: merchant = Data Fiduciary, RTOIQ = Data Processor for buyer data (phone, address, order history). RTOIQ is Fiduciary for merchant account data.
- [ ] Confirm treatment under DPDP Act 2023 and Rules 2025 (notified 13 Nov 2025; core obligations phase in around May 2027) and, until then, IT Act s.43A and the SPDI Rules 2011.

## Documents to finalise
- [ ] Privacy Policy (what is collected, purposes, retention, rights, grievance contact, cross-border transfer, children).
- [ ] Terms of Service (trial terms: 14 days, no auto-charge, downgrade to Free, one trial per organisation, abuse prevention; refund policy; liability cap; governing law and jurisdiction).
- [ ] Data Processing Agreement merchants accept (instructions, confidentiality, security, sub-processors, assistance with rights requests, breach notice timelines, return/deletion at end).
- [ ] Subprocessor list: Vercel (hosting), Supabase (database), Google/Firebase (auth), Razorpay (payments), the email provider, Sentry (errors), any courier/Shopify APIs. State region for each.
- [ ] Grievance Officer name and contact on the site; response timeline.
- [ ] Cookie/consent text if analytics are added.

## Specific questions for counsel
- [ ] Data residency: where Supabase/Vercel regions sit; need for India region or transfer notice.
- [ ] Retention: `trial_claims` hashes kept after deletion (anti-abuse); invoices/GST records (statutory retention); audit logs; backups.
- [ ] Buyer-profiling: risk scoring of identifiable buyers; transparency owed by the merchant; ability for buyers to contest.
- [ ] WhatsApp: use only through the official Business Platform with opt-in and approved templates (the app only exports CSV today).
- [ ] Shopify: custom-app-token model vs App Store mandatory privacy webhooks if ever listed.
- [ ] Breach notification: DPB and affected persons; CERT-In 6-hour reporting for specified incidents (see `INCIDENT_RESPONSE.md`).
- [ ] Marketing claims: no "reduces RTO by X%" without evidence (see `KPI_DASHBOARD_REQUIREMENTS.md`).
- [ ] Company/GST details on invoices; tax treatment of SaaS to Indian merchants.

## Owner actions
Provide counsel with: this checklist, `docs/DATA_RETENTION.md`, `docs/DATABASE_SCHEMA.md`, `docs/BUYER_DATA_REQUESTS_SOP.md`, and the subprocessor list.
