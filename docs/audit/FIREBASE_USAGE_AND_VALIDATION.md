# Firebase API usage map, key restrictions and staging validation plan

Scope: RTOIQ and refund-analyser (both use Firebase project `careful-rex-spz3c`, same web app id, same key; masked fingerprint `AIzaSy…t3Pg`).
No key was rotated or restricted. No credential values are printed here.

## 1. API usage (from source in both repos)
| Surface | Used by | Google API the browser/server calls |
|---|---|---|
| Client Auth: email+password sign-up/sign-in, Google popup, email verification, password reset, ID token | both repos (`src`) | Identity Toolkit (`identitytoolkit.googleapis.com`), Secure Token (`securetoken.googleapis.com`) |
| Client Firestore (`getFirestore`, db `ai-studio-refundanalyser-…`) | both repos | Cloud Firestore (`firestore.googleapis.com`), governed by `firestore.rules` |
| Client App Check (reCAPTCHA v3 / Enterprise, site key env) | both repos | Firebase App Check (`firebaseappcheck.googleapis.com`) + reCAPTCHA |
| Firebase Storage | config has a bucket; **no `firebase/storage` import found** | not used by code |
| Server (`firebase-admin`): `verifyIdToken`, `deleteUser`, revoke sessions, App Check verify, Firestore erasure | both repos | Uses service-account credentials (`FIREBASE_PRIVATE_KEY`, `FIREBASE_CLIENT_EMAIL`), **not the web API key** |
| `identitytoolkit`/`securetoken` strings in RTOIQ `server/app.ts` | CSP `connect-src` allow-list for the browser, not server calls | confirms the browser needs those two APIs |

Privileged credentials: none committed in either repo or history (only a placeholder in docs and detector regexes in tests). The service-account secrets are environment variables only.

## 2. Observed key behaviour (read-only probes from a GitHub runner, 2026-12-04)
- No HTTP-referrer restriction: Identity Toolkit accepted the key with no referrer, `example.invalid`, `rtoiq.com` and the auth domain.
- API restriction present: Maps Geocoding with the key returned "not authorized to use this service or API… API restrictions". The exact allow-list is unknown (needs Cloud Console).
- Not verifiable here: App Check enforcement per API, deployed Firestore rules, OAuth client origins.

## 3. Recommended restrictions (OWNER decision; not applied)
- Application restriction: HTTP referrers for `https://rtoiq.com/*`, `https://www.rtoiq.com/*`, `https://careful-rex-spz3c.firebaseapp.com/*`, every host serving refund-analyser (the shared key must allow both apps), plus staging/preview hosts and `http://localhost:*` only on a dev key.
- API restriction: allow only Identity Toolkit, Token Service (securetoken), Cloud Firestore, Firebase App Check (+ Firebase Installations/reCAPTCHA only if testing shows they are needed). No Storage.
- App Check: enforce for Authentication and Firestore after the clients are confirmed to send tokens; `REQUIRE_APP_CHECK=true` on the RTOIQ server.
- Because both apps share one key, one change affects both; consider a separate web app/key per product.

## 4. Staging-only validation plan (nothing touches production)
1. Create a separate staging Firebase project (or a second web app + key in a test project) and a staging Vercel environment pointing at it.
2. Apply the proposed referrer + API restrictions to the STAGING key only.
3. Tests: sign-up, email verification, sign-in, Google popup, password reset, ID-token refresh, Firestore read/write under rules, App Check token present and enforced. From an unlisted origin the same calls must fail (HTTP 403 `API_KEY_HTTP_REFERRER_BLOCKED`).
4. Record the exact set of Google APIs the app calls (Cloud Console → APIs & Services → Metrics) and shrink the allow-list to that.
5. Only after owner approval, apply the same to production during a low-traffic window with rollback (previous restriction set saved).

Status of each step: NOT RUN (no staging Firebase project was available).
