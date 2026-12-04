# Vercel failure investigation — project `refund-analyser` (team DEVMSDP)

Scope: this document covers ONLY the Vercel project `refund-analyser` (repo `Chakrimanepalli/refund-analyser`).
It is deliberately separate from the RTOIQ readiness review (`RTOIQ_DEPLOYMENT_READINESS.md`).
Date of review: 2026-12-04. Nothing in the refund-analyser repo was modified (read-only clone).

## Decision

**REFUND-ANALYSER: ROOT CAUSE IDENTIFIED** (strong static evidence + later successful Vercel deployments).
The literal first `npm error` line from the two failed Vercel logs was **not read** (no Vercel log access from this
environment), so the cause is *inferred*, not quoted. Details and the logs still needed are in section 6.
"FIX VERIFIED" is NOT claimed for the failed deployments themselves; see section 4 for what was and was not verified.

## 1. The two failures

| | Production | Preview |
|---|---|---|
| Project | refund-analyser | refund-analyser |
| Branch / commit | `main` @ `8ae173f` | `cursor/qa-audit-fixes-9a4d` @ `c2a0f3d` |
| Deployment | `dpl_Epy3VLmJL64Bvng7o5ZNK6FAhEAP` | `dpl_5eJmAmrFzdMNBx8Y8Jmg3pPS7LTP` |
| Vercel result (GitHub commit status) | failure | failure |
| Reported error (from the alert emails) | `Command "npm install" exited with 1` | same |

**Same cause for both.** Commits `8ae173f` and `c2a0f3d` have the identical git tree
(`1ac793c19de576e8a5355977cd025de9a4f1fe18`), so they have byte-identical `package.json`, `package-lock.json` and
`vercel.json`. Production and preview failed on the same inputs.

## 2. Evidence

1. **Offline resolver check of the failing lock** (`npm ls --package-lock-only --all`, Node 22.23.5 / npm 10.9.9,
   inputs extracted from `8ae173f`): `ELSPROBLEMS`, with
   `invalid: esbuild@0.25.12` — required `"^0.27.0 || ^0.28.0"` by `node_modules/vite` (vite 8.3.x).
   Root `package.json` pinned `"esbuild": "^0.25.0"` directly, which cannot satisfy vite 8's peer range.
   This is a genuine, deterministic peer-dependency conflict, i.e. a plausible `npm install` ERESOLVE (exit 1).
2. **Fix commit `202ff1c`** (PR #2, merged; parent `8ae173f`; 2 files changed): `esbuild ^0.25.0 → ^0.28.0`, lockfile
   regenerated (esbuild 0.25.12 → 0.28.2). Its commit message names exactly this conflict. The same offline check on
   `202ff1c` no longer reports the esbuild problem.
3. **Vercel's own status on later commits** (GitHub commit status API, context `Vercel`):
   `8ae173f` failure · `c2a0f3d` failure · `202ff1c` **success** · `524261a` **success** · `06e0de6` (current `main`) **success**.
   Failure → success exactly across the esbuild fix, with the same Vercel `installCommand: npm install`.
4. **Not caused by Node/engine or root directory settings differences**: `vercel.json` is unchanged across the fix;
   only `package.json`/`package-lock.json` changed.

## 3. What was ruled out / checked

| Check | Result |
|---|---|
| package.json vs package-lock consistency | At `8ae173f`: esbuild direct dep (0.25) vs vite peer (0.27/0.28) conflict. At `202ff1c`+: esbuild consistent. |
| Residual `typescript@7.0.2` vs `@typescript-eslint/*` peer `>=4.8.4 <6.1.0` | Present both before and after the fix; pulled in transitively via `@firebase/eslint-plugin-security-rules` → `@typescript-eslint/rule-tester`. **Does not fail installs**: real npm output (GitHub Actions run 46131737543) shows only `npm warn ERESOLVE overriding peer dependency` for it. Non-blocking, but fragile. |
| Node / npm version | `engines.node = 24.x`. No `.nvmrc`/`.npmrc`. Vercel's project Node setting could not be read. GitHub CI uses Node 22 (mismatch, see 5.2). |
| Install scripts / env-dependent deps | `scripts` only has `start` and `build`; no `postinstall`. No evidence of env-dependent installs (not provable without the log). |
| Vercel build settings | `vercel.json`: `framework: null`, `installCommand: npm install`, `buildCommand: npm run build`. Dashboard overrides/root directory could not be read. |
| Two projects sharing a cause with RTOIQ | No. RTOIQ's Vercel deployments succeed on every checked commit (see RTOIQ doc). |

## 4. Fix status

- Smallest safe fix: `esbuild ^0.28.0` + regenerated lock — **already merged** as `202ff1c` (PR #2). No new change is needed for this failure.
- **Verified:** Vercel reports success on `202ff1c`, `524261a` and current `main` `06e0de6`. That is a real Vercel install+build on Vercel's infrastructure, not a local install.
- **Not verified:** the failed deployments' literal npm error text. I did not run `npm install` locally (the sandbox cannot reach the npm registry; ENOTFOUND), and a local success would not have counted anyway.

## 5. Separate findings in the same repo (not the cause of the alerts)

### 5.1 `npm ci` fails in refund-analyser's GitHub Actions CI on `main` (`06e0de6`)
- Project/branch/commit: refund-analyser, `main`, `06e0de6`. Run 46131737543, job `verify`, step "Install dependencies".
- Evidence (real log): `npm error code EUSAGE … package.json and package-lock.json … are not in sync … Missing: jwks-rsa@3.2.0 from lock file`, also `@types/express@4.17.25`, `jose@4.15.9`, `lru-memoizer@2.3.0`, `lru-cache@6.0.0`, `yallist@4.0.0`.
- Root cause (inferred from the log + `package.json`): `overrides: { "firebase-admin": { "jwks-rsa": "3.2.0" } }` is not reflected in the lockfile tree in the form `npm ci` on npm 10.9.9 expects.
- Severity: Medium. Vercel is unaffected (uses `npm install`, which tolerates it), but CI never gets past install, so no tests/build run in Actions for that repo.
- Fix recommendation: on a branch, run `npm install` with registry access on Node 24 / the matching npm, commit the regenerated lockfile, confirm `npm ci` passes locally and in CI.
- Fix applied: No (read-only; no registry access). Tests executed: none by me; evidence is the existing CI log.
- Remaining risk: CI gives no protection until fixed.

### 5.2 Node version mismatch
`engines.node` is `24.x` and several dependencies (`@firebase/*`) require `>=24.12.0`, while refund-analyser CI uses Node 22 (EBADENGINE warnings in the CI log). Severity: Low–Medium. Recommend `node-version: 24` in CI and confirm Vercel's project Node setting is 24.x.

### 5.3 Firebase web API key shared with RTOIQ (cross-project)
The key committed in RTOIQ's `firebase-applet-config.json` has the same fingerprint (`AIzaSyCNO1…t3Pg`, masked) as the key present in refund-analyser history (three commits, up to `eba8df7`). A *different*, earlier key (`AIzaSyDXTF…nI40`, commit `6da4839`) is the one refund-analyser PR #4 refuses as revoked/leaked (hash-based). Whether `CNO1…` is restricted could not be verified. Severity: Medium (Firebase web keys are not secrets, but unrestricted keys can be abused for quota/billing). Action (owner): restrict by HTTP referrer and API list in Google Cloud Console; verify App Check enforcement. Fix applied: No.

## 6. Exactly what is still needed to *confirm* the first error

1. Full build/install log of `dpl_Epy3VLmJL64Bvng7o5ZNK6FAhEAP` and `dpl_5eJmAmrFzdMNBx8Y8Jmg3pPS7LTP`
   (`npx vercel inspect <dpl> --logs`, or Dashboard → Deployments → Building). Look for the first `npm error` / `ERESOLVE` block and the "Node.js version" line near the top.
2. refund-analyser Vercel project settings: Node.js Version, Install Command override, Root Directory, Build & Output overrides.
3. Confirmation that production's current deployment is `06e0de6` or later and healthy (status says success; runtime health not checked).

## 7. Tests actually executed (this investigation)
- Offline `npm ls --package-lock-only --all` on `8ae173f` and `202ff1c` inputs (executed; ELSPROBLEMS on the former, esbuild clean on the latter).
- GitHub commit-status and check-run API reads for 5 commits (executed).
- Read of real CI install log, run 46131737543 (executed).
- NOT executed: any real `npm install`/`npm ci`/build for refund-analyser (no registry access).
