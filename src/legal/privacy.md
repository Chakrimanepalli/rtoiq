# Privacy Policy

**Effective:** {{EFFECTIVE_DATE}} · **Version:** {{VERSION}}

RTOIQ (rtoiq.com) is run by {{OPERATOR}} ("we", "us"). This policy explains what personal data RTOIQ handles, why, who else touches it, how long we keep it and how you can control it. It is written to meet India's Digital Personal Data Protection Act, 2023 (DPDP Act).

## 1. Our two roles

- **Your account data:** for the details of the people who sign in to RTOIQ, we decide how the data is used, so we are the Data Fiduciary.
- **Your buyers' order data:** the merchant who uploads or syncs orders decides why that data is processed, so the merchant is the Data Fiduciary and we are the Data Processor. We use that data only to provide RTOIQ to that merchant, as set out in the [Data Processing Addendum](/dpa). Buyers who want to use their rights should contact the store they ordered from; we will help that store respond.

## 2. What we collect

1. **Account details:** email address, display name, sign-in records from Google Firebase, your role in the organisation, and the date and version of the Terms you accepted.
2. **Organisation and billing details:** store and workspace names, settings, billing name and address, GSTIN if you give one, and records of payments and invoices. We never see or store your full card or bank details; Razorpay handles those.
3. **Order data you upload or sync:** order ID and date, customer ID, phone number, shipping address and pincode, payment mode, order value, delivery or RTO outcome, return reasons, and your team's review notes.
4. **Connection secrets:** store access tokens and webhook secrets you save. These are encrypted. API keys are stored only as a one-way hash.
5. **Usage and security records:** request logs, rate-limit counters and an audit log of actions taken in your organisation. Logs are scrubbed of tokens, keys, emails, phone numbers and street addresses before they are written.
6. **Website analytics:** if analytics is switched on, Google Analytics and Vercel Web Analytics record page visits on rtoiq.com (pages viewed, rough location, device and browser). They do not receive order data.

## 3. Why we use it

- To run RTOIQ for you: sign-in, processing your orders, showing risk scores and reports, sending the alerts you set up.
- To keep the service safe: preventing abuse, investigating security problems and enforcing one free trial per business.
- To bill paid plans and keep invoices as the law requires.
- To understand which pages of our website are used, so we can improve it.

We do not sell personal data, we do not use your buyers' data to train models or for any other merchant, and we do not show ads inside RTOIQ.

## 4. Who else processes the data

| Provider | What it does for RTOIQ | Where |
|---|---|---|
| Cloudflare | Hosts the website and API | Global network |
| Google Firebase | Sign-in, bot protection (App Check) and optional workspace sync | Google Cloud |
| PostgreSQL database host | Stores organisations, orders, settings and encrypted backups | Managed cloud database |
| Razorpay | Takes payments for paid plans | India |
| Resend or our email provider | Sends sign-in, alert and billing emails | Email provider's cloud |
| Google Analytics, Vercel Web Analytics | Website visit statistics (only if switched on) | Google, Vercel |
| Sentry | Error reports, with personal data removed (only if switched on) | Sentry's cloud |

Some of these providers store data outside India. We use only providers that protect data under their own security terms, and we will follow any rules the Indian government sets on transfers to particular countries.

## 5. How we keep it safe

- Every request is checked on our server against the signed-in person's organisation membership and role, so one merchant cannot see another merchant's data. Automated tests check this on every change.
- Store tokens, webhook secrets and backups are encrypted with AES-256-GCM. Pages are served over HTTPS only.
- Phone numbers and addresses are masked on screen by default.

No system is perfectly secure. If a breach affects your data, we will tell affected account owners and the Data Protection Board of India as the DPDP Act requires.

## 6. How long we keep it

- **Orders and audit logs:** for the period your plan allows (90 days on the Free plan, longer on paid plans), or less if you shorten it in Settings. A daily job deletes older records.
- **Webhook events and backups:** up to 30 days on the Free plan, longer on paid plans.
- **Deleted accounts:** sign-ins, API keys, store secrets and backups are removed straight away. Everything else is permanently deleted 30 days later, so an account deleted by mistake can be restored.
- **Kept longer:** payment and invoice records for as long as tax law requires, and a one-way hash used to stop repeat free trials.

## 7. Your rights

You can:

- **See and export your data** at any time from Settings (a .zip file of your account, organisations, orders, reviews and audit log).
- **Correct your data** in Settings or by asking us.
- **Delete your account** from Settings. If other people are active in your organisation, the owner role must be handed over or the members removed first.
- **Withdraw consent** by deleting your account. This does not affect processing done before.
- **Nominate someone** to act for you if you die or cannot act, by writing to us.
- **Complain** to us first at {{PRIVACY_EMAIL}}. We will reply as soon as we can and within the time the law requires. If you are not satisfied, you can complain to the Data Protection Board of India.

## 8. Cookies and browser storage

RTOIQ stores your sign-in state and display preferences in your browser so the app works. If website analytics is switched on, Google Analytics sets its own cookies.

## 9. Children

RTOIQ is for businesses. It is not meant for anyone under 18 and we do not knowingly collect children's data.

## 10. Changes

We will post changes here and change the version number. If a change matters, we will email account owners before it takes effect.

## 11. Contact

Privacy questions and grievances: {{PRIVACY_EMAIL}}. RTOIQ is run by {{OPERATOR}}.
