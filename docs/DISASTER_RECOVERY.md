# RTOIQ Disaster Recovery & Backup Runbook

## 1. Recovery Objectives
- **RPO (Recovery Point Objective):** <= 15 minutes via managed PostgreSQL Point-in-Time Recovery (PITR) + per-import encrypted `workspace_backups` (`pre_import` and `pre_restore` snapshots).
- **RTO (Recovery Time Objective):** <= 60 minutes for primary database and API service restoration.

## 2. Automated & Application-Level Backups
1. **Managed PostgreSQL WAL / PITR:** Enable daily automated snapshots and continuous WAL archiving in Supabase / Cloud SQL with minimum 30-day retention.
2. **Encrypted Workspace Backups (`workspace_backups`):**
   - Encrypted with AES-256-GCM (`ENCRYPTION_KEY`) and verified using SHA-256 checksums (`checksum_sha256`).
   - Created manually (`manual`), automatically before destructive CSV replacement (`pre_import`), and automatically before restoration (`pre_restore`).
   - Stored with 30-day TTL (`expires_at`) and strictly scoped by `tenant_id`.

## 3. Key Management & Rotation
- Back up `ENCRYPTION_KEY` in a separate Hardware Security Module / Cloud KMS / Vault offline from the database.
- **Warning:** Losing `ENCRYPTION_KEY` makes encrypted `integrations` credentials and `workspace_backups` unrecoverable.
- To rotate keys safely: decrypt existing records with the previous key in a maintenance script, re-encrypt with the new key, update `checksum_sha256` if unchanged (or keep plaintext JSON checksum), and swap `ENCRYPTION_KEY`.

## 4. Database Restore Procedure
1. Put API tier in maintenance mode or stop write traffic.
2. Restore PostgreSQL to target PITR timestamp (`psql` / managed console restore) into a clean database instance.
3. Verify table row counts (`tenants`, `subscriptions`, `workspace_backups`, `payment_events`).
4. Point `DATABASE_URL` to restored instance, keep identical `ENCRYPTION_KEY`, and verify `GET /api/health` returns `dbOk: true`.
5. For single-tenant rollback without global DB restore, an Organization `OWNER` or `ADMIN` can restore a prior snapshot via Settings -> Cloud Backups (`POST /api/backups/:id/restore`), which automatically creates a `pre_restore` backup first.
