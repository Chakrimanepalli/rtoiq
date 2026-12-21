# Data Processing Addendum

**Effective:** {{EFFECTIVE_DATE}} · **Version:** {{VERSION}}

This Addendum forms part of the [Terms of Service](/terms) between RTOIQ, run by {{OPERATOR}} ("the Processor"), and the merchant using RTOIQ ("the Merchant"). It covers the personal data of the Merchant's buyers that the Merchant uploads or syncs.

## 1. Roles

The Merchant is the Data Fiduciary for its buyers' personal data. The Processor processes that data only on the Merchant's instructions, which are the actions the Merchant takes in RTOIQ and these Terms.

## 2. What is processed and why

- **Buyers' data:** order ID, customer ID, phone number, shipping address, pincode, order date and value, payment mode, delivery or RTO outcome, return reasons and the Merchant's review notes.
- **Purpose:** cleaning and combining order files, working out RTO and return trends, scoring customers and pincodes for risk, checking COD orders before dispatch, and sending the alerts and exports the Merchant asks for.
- **Not allowed:** card numbers, bank details, government ID numbers, passwords and health data must not be uploaded.

## 3. The Processor's promises

The Processor will:

1. process buyers' data only to provide RTOIQ to that Merchant, never for its own purposes, another merchant, advertising or model training;
2. keep each Merchant's data separate: every request is checked on the server against the signed-in person's organisation, and API keys only reach their own organisation's data;
3. protect the data with the measures in section 5;
4. make sure anyone with access to production data is bound to keep it confidential;
5. help the Merchant answer buyers who use their rights under the DPDP Act, using export, correction and deletion tools or by request to {{PRIVACY_EMAIL}};
6. delete the data when the Merchant deletes it, when it passes the retention period, or within 30 days of account deletion, except where the law requires longer.

## 4. Sub-processors

The Merchant agrees that the Processor may use the providers listed in section 4 of the [Privacy Policy](/privacy). We will add any new provider to that list before it starts handling buyers' data. A Merchant who objects may delete its account.

## 5. Security measures

- Server-side checks on every request against organisation membership and role (owner, admin, analyst, viewer), with automated tests that one merchant cannot read another's data.
- AES-256-GCM encryption for store tokens, webhook secrets and backups; API keys stored as one-way hashes; HTTPS only.
- Logs scrubbed of tokens, keys, emails, phone numbers and addresses.
- Signature checks on incoming store and courier webhooks, and blocks on requests to private network addresses.
- An audit log of actions in each organisation.

## 6. Breaches

If the Processor becomes aware of a breach affecting a Merchant's buyers' data, it will tell the Merchant's account owners by email without undue delay, and within 72 hours where possible, with what is known about the breach and what is being done.

## 7. Merchant's duties

The Merchant confirms it has a lawful basis to share its buyers' data with RTOIQ, has given buyers any notice the DPDP Act requires, and uploads only the fields listed in section 2.
