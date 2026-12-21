# Security and Vulnerability Reporting

**Effective:** {{EFFECTIVE_DATE}} · **Version:** {{VERSION}}

## How we protect merchants' data

- **Each merchant's data stays separate.** Every request is checked on our server against the signed-in person's organisation membership and role (owner, admin, analyst or viewer). API keys and webhook addresses only reach their own organisation's data. Automated tests check on every change that one merchant cannot read or change another merchant's data.
- **Secrets are encrypted.** Store access tokens, webhook secrets and backups are encrypted with AES-256-GCM. API keys are stored only as one-way hashes and cannot be shown again after you create them.
- **Safe connections.** The site is served over HTTPS only, with strict browser security headers. Incoming webhooks from Shopify, WooCommerce, Shiprocket and Delhivery must carry a valid signature. Outgoing store connections cannot reach private network addresses.
- **Less personal data in logs.** Logs are scrubbed of tokens, keys, emails, phone numbers and addresses. Phone numbers and addresses are masked on screen by default.
- **Audit log.** Owners and admins can see who did what in their organisation.

RTOIQ does not hold SOC 2, ISO 27001 or other third-party security certifications.

## Reporting a vulnerability

We welcome reports made in good faith. Email {{SECURITY_EMAIL}} with the steps to reproduce the problem and the page or API endpoint affected. We aim to reply within 2 working days.

- **In scope:** rtoiq.com, www.rtoiq.com, the /api endpoints and webhook endpoints.
- **Please:** test only with accounts and data you created; never access, change or download another merchant's data; do not run denial-of-service tests, spam, or social engineering against users or us; give us reasonable time to fix a problem before you talk about it publicly.

We will not take legal action against anyone who follows these rules.
