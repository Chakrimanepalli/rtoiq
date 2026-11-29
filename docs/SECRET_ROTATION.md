# Secret Rotation Runbook (RTOIQ)

This runbook covers rotating credentials with zero downtime and minimum blast radius. Never commit live keys, `.env` files, or private certificates to Git.

---

## 1. Firebase Web API Key Rotation (Mandatory Before Launch)

A legacy Firebase Web API key was previously stored in `firebase-applet-config.json` in Git history. Treat that key as compromised and rotate it in Google Cloud Console before enabling live user sign-ins.

1. Open **Google Cloud Console -> APIs & Services -> Credentials** for the Firebase project (`careful-rex-spz3c` or your production project).
2. Locate the old browser key (`AIza...`) from commit history and **do not delete it immediately** until the replacement is deployed if live traffic exists (or delete it immediately before launch).
3. Click **Create Credentials -> API Key**.
4. **Application restrictions**: Select **Websites (HTTP referrers)** and allow ONLY:
   - `https://www.rtoiq.com/*`
   - `https://www.rtoiq.com/*`
   - Your staging origin (if applicable)
   - `http://localhost:3000/*` (staging/dev project key only — never add localhost to your production key)
5. **API restrictions**: Select **Restrict key** and enable ONLY:
   - Identity Toolkit API
   - Token Service API
   - Cloud Firestore API
6. Set the new key in your deployment secret manager as `VITE_FIREBASE_API_KEY` (and rebuild the Vite frontend so `dist/` embeds the restricted public key). Keep `"apiKey": ""` in `firebase-applet-config.json`.
7. Once deployed and verified, **delete** the old `AIza...` key in Google Cloud Console.

---

## 2. `ENCRYPTION_KEY` Rotation (Zero-Downtime Keyring Rollover)

RTOIQ encrypts merchant integration credentials (`tenant_integrations.credentials_encrypted`, `webhook_secret_encrypted`) and server backups (`workspace_backups.payload_encrypted`) with AES-256-GCM using key-versioned envelopes:

- Legacy format: `v1:<iv_b64>:<tag_b64>:<ciphertext_b64>` (implicitly key `k1`)
- Current format: `v2:<keyId>:<iv_b64>:<tag_b64>:<ciphertext_b64>`

Because the key ID is stored inside every ciphertext envelope, old and new keys coexist cleanly during rotation:

1. **Generate a new 32-byte key**:
   ```bash
   openssl rand -hex 32
   ```
2. **Stage both keys in your secret manager** (do not remove the old key yet):
   - `ENCRYPTION_KEY_ID=k2`
   - `ENCRYPTION_KEY=<NEW_64_CHAR_HEX_KEY>`
   - `ENCRYPTION_KEY_PREVIOUS_ID=k1`
   - `ENCRYPTION_KEY_PREVIOUS=<OLD_64_CHAR_HEX_KEY>`
   *(Or provide a full keyring via `ENCRYPTION_KEYS_JSON='{"k1":"<old>","k2":"<new>"}'`).*
3. **Roll the application servers** so all running processes encrypt new writes with `k2` while continuing to decrypt `k1` and legacy `v1` records seamlessly.
4. **Run the re-encryption migration** (test with `--dry-run` first):
   ```bash
   npx tsx scripts/reencryptSecrets.ts --dry-run
   npx tsx scripts/reencryptSecrets.ts
   ```
5. **Retire the old key**: Confirm 0 rows remain on `k1`/`v1` (`--dry-run` reports `0`), then remove `ENCRYPTION_KEY_PREVIOUS`, `ENCRYPTION_KEY_PREVIOUS_ID`, and `k1` from `ENCRYPTION_KEYS_JSON`.

---

## 3. Firebase Admin Service Account Rotation

1. Open **Firebase Console -> Project Settings -> Service Accounts**.
2. Generate a new private key JSON and extract `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY`.
3. Update deployment secrets, restart servers, and verify `GET /api/ready` and `POST /api/auth/session`.
4. Delete the old private key ID in **Google Cloud Console -> IAM -> Service Accounts -> Keys**.

---

## 4. Razorpay Keys & Webhook Secrets

1. **API Keys**: In Razorpay Dashboard -> Account & Settings -> API Keys, regenerate keys, update `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`, and redeploy.
2. **Webhook Secret**: Generate a new high-entropy secret (`openssl rand -hex 32`), update Razorpay Dashboard webhook configuration and `RAZORPAY_WEBHOOK_SECRET` together during a low-traffic window, and verify webhook signature checks pass.
