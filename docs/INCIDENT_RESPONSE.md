# RTOIQ Security Incident Response Plan

## 1. Severity Classification
- **SEV-1 (Critical):** Suspected cross-tenant data exposure, leaked `ENCRYPTION_KEY` / `RAZORPAY_KEY_SECRET` / `FIREBASE_PRIVATE_KEY`, active unauthorized payment/webhook tampering, or production DB compromise.
- **SEV-2 (High):** Repeated brute-force/credential stuffing, compromised merchant API key or user session, SSRF probe attempt, or elevated 5xx failures.
- **SEV-3 (Medium/Low):** Failed webhook signatures from misconfigured merchant store, single-tenant quota lockouts.

## 2. Immediate Containment Playbook
1. **Compromised User Account or Token:**
   - Call `POST /api/auth/revoke-sessions` (or trigger `revokeRefreshTokens(uid)` + `updateUser(uid, { disabled: true })` via Firebase Admin).
   - Confirm `FIREBASE_AUTH_CHECK_REVOKED=true` so prior JWTs fail immediately (`401 SESSION_REVOKED`).
2. **Compromised Tenant API Key or Store Credential:**
   - Revoke tenant API key via `DELETE /api/api-keys/:id` (sets `revoked_at`, hashed lookup rejects immediately).
   - Delete or rotate connector credentials via `DELETE /api/integrations/:provider/credentials` or `PUT`.
3. **Suspected Webhook Secret Leak:**
   - Rotate per-tenant webhook secret in `integrations` (`PUT /api/integrations/:provider/credentials`) or rotate global `RAZORPAY_WEBHOOK_SECRET` and re-deploy.
   - Verify `REQUIRE_WEBHOOK_SECRETS=true` is active so unconfigured endpoints fail closed (`503`).
4. **Suspected `ENCRYPTION_KEY` Exposure:**
   - Immediately revoke third-party Shopify/WooCommerce tokens at the upstream merchant platforms, generate a fresh 32-byte `ENCRYPTION_KEY`, re-encrypt stored backups, and force credential re-entry.

## 3. Forensics & Audit Inspection
- Query `audit_logs` by `tenant_id`, `actor_user_id`, and `request_id` (`X-Request-Id` response header correlates structured server logs and Sentry exceptions without exposing raw buyer phone/address/token values).
- Inspect `payment_events` (`provider_event_id`, `signature_verified`) and `webhook_events` (`payload_sha256`, `verified`, `status`) to trace external ingestion.

## 4. DPDP & User Notification
- Follow statutory timelines under India's Digital Personal Data Protection (DPDP) Act and applicable merchant SLAs when notifying affected organization owners of confirmed personal data incidents.
- Support individual erasure requests via `DELETE /api/account` (ownership must be transferred first if deleting an owner of a multi-member organization).
