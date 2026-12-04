<!-- REQUIRES LEGAL REVIEW -->
> **DRAFT — pending review by qualified Indian legal counsel. This text is not legal advice.**

# Security Architecture & Vulnerability Disclosure Policy

**Effective Version:** 2026-11-21
**Product:** RTOIQ (`https://www.rtoiq.com`)
**Security Contact:** `security@rtoiq.com`
**Legal Review Status:** Public-test draft pending qualified legal counsel review.

## 1. Platform Security Controls

RTOIQ implements technical controls designed to isolate workspaces and protect configuration secrets during free public testing:

- **Tenant & Database Isolation:** Every organization (`tenant_id`) is scoped on the server from verified Firebase Auth JWT tokens and database memberships (`OWNER`, `ADMIN`, `ANALYST`, `VIEWER`), backed by PostgreSQL Row-Level Security (`SET LOCAL app.current_tenant_id`).
- **Encryption at Rest:** Storefront access tokens, webhook signing secrets, and encrypted workspace backups are encrypted with **AES-256-GCM** using versioned keys (`v2:<keyId>:...`). Tenant API keys are stored as SHA-256 hashes and are not retrievable in plaintext after creation.
- **Transport & Header Hardening:** Production deployments serve HTTPS with `HSTS`, strict `Content-Security-Policy` (without `unsafe-inline` scripts), `X-Frame-Options: DENY`, `Cache-Control: no-store` on authenticated API responses, and explicit CORS origin allowlisting.
- **Webhook & SSRF Hardening:** Inbound Shopify, WooCommerce, Shiprocket, and Delhivery webhooks verify HMAC-SHA256 / token signatures against raw request bodies with idempotent replay checks (plus billing webhooks when commercial billing is enabled). Outbound storefront connectors validate hostnames and resolved public DNS IPs, block private/loopback/link-local IPv4 and IPv6 ranges, and disable HTTP redirects.
- **Privacy Redaction:** Structured server logs scrub bearer tokens, API keys, emails, phone digits, street addresses, and encrypted blobs. UI PII masking hides customer phones and addresses on screen.

*Notice: RTOIQ is a free public test service provided "as is" and does not claim third-party security certifications or formal compliance attestations.*

## 2. Vulnerability Disclosure Policy

We welcome responsible, good-faith security reports. Machine-readable details are published at `/.well-known/security.txt`.

- **How to Report:** Email **`security@rtoiq.com`** with clear reproduction steps and affected endpoint. Please allow reasonable time to remediate before public disclosure.
- **In-Scope Targets:** `https://www.rtoiq.com`, `/api/*`, and webhook verification endpoints.
- **Rules of Engagement:**
  - Test only accounts, API keys, and workspaces you created. Never access, modify, or exfiltrate another tenant's data.
  - Do not run automated denial-of-service scans, credential stuffing, or social engineering against users or infrastructure.
- **Response Approach:** During this public test phase, we aim on a best-effort basis to acknowledge valid reports within **48 business hours**.
