# Dependency Security Report

Updated after production SaaS security remediation and live lockfile audit (`npm i --package-lock-only --ignore-scripts && npm audit --json`, temporary `package-lock.json` removed afterwards to preserve `bun.lock`).

## Current Package Inventory (`package.json`)

### Production Dependencies
- `@firebase/eslint-plugin-security-rules`: `^0.0.2`
- `@sentry/node`: `^11.16.0` (server exception monitoring with PII/secret scrubbing)
- `@tailwindcss/vite`: `^4.3.3`
- `@types/cors`: `^2.8.19`
- `@types/d3`: `^7.4.3`
- `@types/express`: `^5.0.6`
- `@types/nodemailer`: `^8.0.2`
- `@types/papaparse`: `^5.5.2`
- `@types/pg`: `^8.23.1`
- `@types/supertest`: `^7.2.1`
- `@vitejs/plugin-react`: `^6.1.1`
- `cors`: `^2.8.6`
- `d3`: `^7.9.2`
- `eslint`: `^10.15.0`
- `express`: `^5.3.0`
- `express-rate-limit`: `^8.7.5`
- `firebase`: `^13.3.0`
- `firebase-admin`: `^14.5.1`
- `helmet`: `^8.3.0`
- `jspdf`: `^4.2.1`
- `jspdf-autotable`: `^5.0.9`
- `lucide-react`: `^0.546.0`
- `motion`: `^12.23.24`
- `nodemailer`: `^10.6.0`
- `papaparse`: `^5.7.1`
- `pg`: `^8.23.1`
- `react` / `react-dom`: `^19.0.1`
- `supertest`: `^7.3.2`
- `vite`: `^8.3.0`
- `zod`: `^4.6.7`

### Dev Dependencies & Overrides
- `@types/node`: `^22.14.0`
- `@types/react`: `^19.3.0`
- `@types/react-dom`: `^19.3.0`
- `autoprefixer`: `^10.4.21`
- `esbuild`: `^0.28.0`
- `tailwindcss`: `^4.3.3`
- `tsx`: `^4.21.0`
- `typescript`: `^7.0.2`
- `vitest`: `^5.1.0`
- `overrides`: `@grpc/grpc-js` pinned to `1.14.7`.

## Live `npm audit --json` Results

- **Command**: `npm i --package-lock-only --ignore-scripts && npm audit --json`
- **Packages Audited**: `592`
- **Vulnerability Counts**:
  - `critical`: `0`
  - `high`: `0`
  - `moderate`: `0`
  - `low`: `0`
  - `info`: `0`
  - `total`: `0`
- **Notes**:
  - Zero known runtime or dev-toolchain advisories detected across all 592 audited packages.
  - Note on Node engine warning from `npm`: `@firebase/*` packages declare `engines.node >= 24.12.0` while local dev runs Node `v22.23.2`; runtime and Vitest suites pass cleanly on Node 22, and production container/host targets should deploy Node `>=22` (or `24 LTS` if aligning strictly with `@firebase/*` engine metadata).
  - `@typescript-eslint/*` peer range from `@firebase/eslint-plugin-security-rules` warns against `typescript@7.0.2` (`>=4.8.4 <6.1.0`); `tsc --noEmit` and Vite builds run cleanly.
