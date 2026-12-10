import crypto from 'node:crypto';
import { Pool, type PoolClient } from 'pg';
import type { CanonicalOrderPayload, ConnectorSource } from './connectors.ts';
import { decryptSecret, encryptSecret, sha256Hex } from './crypto.ts';
import { computeEntitlementsSnapshot } from './entitlements.ts';
import { CURRENT_TERMS_VERSION } from '../src/legal/constants.ts';
import {
  normalizePlanId,
  SAAS_PLAN_CATALOG,
  type BillingCycle,
  type SaasPlanId,
} from './plansCatalog.ts';
import { formatGstDocumentNumber, getIndianFinancialYear } from './gst.ts';
import {
  decryptInvoicePdfBuffer,
  encryptInvoicePdf,
  renderGstInvoicePdfBuffer,
} from './invoicePdf.ts';
import type { CreateGstInvoiceInput, SaasDataStore } from './storeMemory.ts';
import { logStructured } from './logger.ts';
import { buildPgPoolConfig } from './pgPoolConfig.ts';
import { TrialStartRejected, type TrialStartInput, type TrialStartOutcome } from './trial.ts';
import { startTrialInTx } from './trialStartPg.ts';
import type {
  AccountExportBundle,
  AuditLogRecord,
  BackupDetailRecord,
  BackupSummaryRecord,
  BackupType,
  BillingCheckoutSessionRecord,
  CustomerReviewStored,
  EmailDeliveryLogRecord,
  IntegrationConfigRecord,
  InvoiceLineItem,
  InvoicePartySnapshot,
  InvoiceRecord,
  MembershipStatus,
  PaymentEventRecord,
  RetentionPurgeSummary,
  StoredWebhookEvent,
  SubscriptionRecord,
  SubscriptionStatus,
  TenantApiKeyRecord,
  TenantInvitationRecord,
  TenantMemberRecord,
  TenantRecord,
  TenantRole,
  UsageRecord,
  UserRecord,
  WorkspaceBackupPayload,
  WorkspaceRecord,
} from './types.ts';

function slugify(raw: string): string {
  const base = String(raw || 'org')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return base.length >= 2 ? base : 'store';
}

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

function iso(v: unknown): string {
  if (!v) return '';
  return v instanceof Date ? v.toISOString() : String(v);
}

function isoOrNull(v: unknown): string | null {
  if (!v) return null;
  return v instanceof Date ? v.toISOString() : String(v);
}

function mapUser(r: Record<string, unknown>): UserRecord {
  return {
    id: String(r.id),
    firebaseUid: String(r.firebase_uid),
    email: String(r.email),
    emailVerified: Boolean(r.email_verified),
    displayName: String(r.display_name || 'Store Owner'),
    mfaEnrolled: Boolean(r.mfa_enrolled),
    disabledAt: isoOrNull(r.disabled_at),
    revokedBefore: isoOrNull(r.revoked_before),
    activeTenantId: r.active_tenant_id ? String(r.active_tenant_id) : null,
    dpdpConsentAt: isoOrNull(r.dpdp_consent_at),
    dpdpConsentVersion: String(r.dpdp_consent_version || CURRENT_TERMS_VERSION),
    deletedAt: isoOrNull(r.deleted_at),
    deletionScheduledFor: isoOrNull(r.deletion_scheduled_for),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function mapTenant(r: Record<string, unknown>): TenantRecord {
  return {
    id: String(r.id),
    slug: String(r.slug),
    name: String(r.name),
    ownerUserId: String(r.owner_user_id),
    billingEmail: String(r.billing_email || ''),
    legalName: String(r.legal_name || ''),
    billingAddress: String(r.billing_address || ''),
    billingStateCode: String(r.billing_state_code || ''),
    billingStateName: String(r.billing_state_name || ''),
    gstin: String(r.gstin || ''),
    pan: String(r.pan || ''),
    defaultCurrency: String(r.default_currency || 'INR'),
    requireMfa: Boolean(r.require_mfa),
    retentionDaysOrders: Number(r.retention_days_orders ?? 365),
    retentionDaysAudit: Number(r.retention_days_audit ?? 365),
    retentionDaysWebhooks: Number(r.retention_days_webhooks ?? 90),
    retentionDaysBackups: Number(r.retention_days_backups ?? 90),
    deletedAt: isoOrNull(r.deleted_at),
    deletionScheduledFor: isoOrNull(r.deletion_scheduled_for),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

function mapWorkspace(r: Record<string, unknown>): WorkspaceRecord {
  return {
    id: String(r.id),
    tenantId: String(r.tenant_id),
    name: String(r.name),
    slug: String(r.slug),
    currencyCode: String(r.currency_code || 'INR'),
    highRiskThreshold: Number(r.high_risk_threshold ?? 50),
    rtoAlertThreshold: Number(r.rto_alert_threshold ?? 20),
    highCodVerifyAmount: Number(r.high_cod_verify_amount ?? 2500),
    playbookConfig: (r.playbook_config as Record<string, unknown>) || {},
    alertMailConfig: (r.alert_mail_config as WorkspaceRecord['alertMailConfig']) || {
      emailAlertsEnabled: true,
      minSeverity: 'high',
      recipients: [],
    },
    deletedAt: isoOrNull(r.deleted_at),
    createdAt: iso(r.created_at),
    updatedAt: iso(r.updated_at),
  };
}

export class PostgresSaasDataStore implements SaasDataStore {
  readonly driver = 'postgres' as const;
  /** Tenant runtime pool (DATABASE_URL). Every tenant-data query runs in a transaction with context set. */
  private pool: Pool;
  /**
   * System runtime pool (SYSTEM_DATABASE_URL, role rtoiq_system). Used ONLY by the fixed set of
   * cross-tenant methods below (pre-tenant lookups by hashed token/key/slug, background workers,
   * crons, rate limiting). Never handed to route handlers. Falls back to the tenant pool when unset,
   * which keeps today's single-URL deployments working unchanged.
   */
  private sys: Pool;

  constructor(databaseUrl: string, sslEnabled: boolean, systemDatabaseUrl?: string) {
    this.pool = new Pool(buildPgPoolConfig(databaseUrl, sslEnabled));
    this.sys = systemDatabaseUrl && systemDatabaseUrl !== databaseUrl
      ? new Pool(buildPgPoolConfig(systemDatabaseUrl, sslEnabled))
      : this.pool;
    for (const p of new Set([this.pool, this.sys])) {
      p.on('error', (err) => {
        logStructured('warn', 'pg.pool_error', {
          error: err.message,
        });
      });
    }
  }

  /** The system pool: used for rate limiting, realtime NOTIFY and readiness pings. */
  getPgPool(): Pool | null {
    return this.sys;
  }

  /** Closes both pools (tests and scripts). */
  async close(): Promise<void> {
    await this.pool.end();
    if (this.sys !== this.pool) await this.sys.end();
  }

  /**
   * Runs fn in a transaction on the tenant pool with server-derived identity context. Values come
   * only from verified auth (Firebase uid from a verified ID token, user id from our own lookup),
   * never from request bodies. set_config(..., true) scopes them to this transaction.
   */
  private async withUserCtx<T>(
    ctx: { userId?: string | null; firebaseUid?: string | null },
    fn: (client: PoolClient) => Promise<T>
  ): Promise<T> {
    return this.withTenantTx(null, ctx.userId || null, async (c) => {
      if (ctx.firebaseUid) {
        await c.query(`SELECT set_config('app.current_firebase_uid', $1, true)`, [ctx.firebaseUid]);
      }
      return fn(c);
    });
  }

  private async withTenantTx<T>(
    tenantId: string | null,
    userId: string | null,
    fn: (client: PoolClient) => Promise<T>
  ): Promise<T> {
    const client = await this.pool.connect();
    // If ROLLBACK itself fails the connection is in an unknown state:
    // destroy it instead of handing it back to the pool.
    let brokenConnection = false;
    try {
      await client.query('BEGIN');
      if (tenantId) {
        await client.query(`SELECT set_config('app.current_tenant_id', $1, true)`, [tenantId]);
      }
      if (userId) {
        await client.query(`SELECT set_config('app.current_user_id', $1, true)`, [userId]);
      }
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {
        brokenConnection = true;
      });
      throw err;
    } finally {
      client.release(brokenConnection);
    }
  }

  async ping() {
    const started = Date.now();
    await this.pool.query('SELECT 1');
    if (this.sys !== this.pool) await this.sys.query('SELECT 1');
    return { ok: true, driver: 'postgres' as const, latencyMs: Date.now() - started };
  }

  async getUserByFirebaseUid(firebaseUid: string): Promise<UserRecord | null> {
    const { rows } = await this.withUserCtx({ firebaseUid }, (c) => c.query(
      'SELECT * FROM public.users WHERE firebase_uid = $1 AND deleted_at IS NULL LIMIT 1',
      [firebaseUid]
    ));
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async isFirebaseUidSoftDeleted(firebaseUid: string): Promise<boolean> {
    const { rows } = await this.withUserCtx({ firebaseUid }, (c) => c.query(
      'SELECT 1 FROM public.users WHERE firebase_uid = $1 AND deleted_at IS NOT NULL LIMIT 1',
      [firebaseUid]
    ));
    return rows.length > 0;
  }

  async getUserById(userId: string): Promise<UserRecord | null> {
    const { rows } = await this.withUserCtx({ userId }, (c) => c.query(
      'SELECT * FROM public.users WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
      [userId]
    ));
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async upsertUserFromAuth(input: {
    firebaseUid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    mfaEnrolled: boolean;
  }) {
    const existing = await this.getUserByFirebaseUid(input.firebaseUid);
    if (existing) {
      const { rows } = await this.withUserCtx({ userId: existing.id }, (c) => c.query(
        `UPDATE public.users
         SET email = $2, email_verified = $3, display_name = $4, mfa_enrolled = (mfa_enrolled OR $5)
         WHERE id = $1
         RETURNING *`,
        [
          existing.id,
          input.email.toLowerCase(),
          input.emailVerified,
          input.displayName || existing.displayName,
          input.mfaEnrolled,
        ]
      ));
      const user = mapUser(rows[0]);
      const tenants = await this.listUserTenants(user.id);
      if (tenants.length > 0) {
        const tenant =
          tenants.find((t) => t.tenant.id === user.activeTenantId)?.tenant || tenants[0].tenant;
        const wsList = await this.listWorkspaces(tenant.id);
        const workspace =
          wsList[0] || (await this.createWorkspace(tenant.id, { name: tenant.name }));
        return { user, tenant, workspace, isNewUser: false };
      }
      const createdOrg = await this.createTenant(user.id, {
        name: `${user.displayName}'s Store`,
      });
      await this.withUserCtx({ userId: user.id }, (c) => c.query('UPDATE public.users SET active_tenant_id = $2 WHERE id = $1', [
        user.id,
        createdOrg.tenant.id,
      ]));
      user.activeTenantId = createdOrg.tenant.id;
      return { user, ...createdOrg, isNewUser: false };
    }

    const { rows } = await this.withUserCtx({ firebaseUid: input.firebaseUid }, (c) => c.query(
      `INSERT INTO public.users (firebase_uid, email, email_verified, display_name, mfa_enrolled, dpdp_consent_at, dpdp_consent_version)
       VALUES ($1, $2, $3, $4, $5, NOW(), $6)
       RETURNING *`,
      [
        input.firebaseUid,
        input.email.toLowerCase(),
        input.emailVerified,
        input.displayName || input.email.split('@')[0] || 'Store Owner',
        input.mfaEnrolled,
        CURRENT_TERMS_VERSION,
      ]
    ));
    const user = mapUser(rows[0]);
    const createdOrg = await this.createTenant(user.id, {
      name: `${user.displayName}'s Store`,
    });
    await this.withUserCtx({ userId: user.id }, (c) => c.query('UPDATE public.users SET active_tenant_id = $2 WHERE id = $1', [
      user.id,
      createdOrg.tenant.id,
    ]));
    user.activeTenantId = createdOrg.tenant.id;
    return { user, ...createdOrg, isNewUser: true };
  }

  async revokeUserSessions(userId: string): Promise<void> {
    await this.withUserCtx({ userId }, (c) => c.query('UPDATE public.users SET revoked_before = NOW() WHERE id = $1', [userId]));
  }

  async recordDpdpConsent(
    userId: string,
    version: string = CURRENT_TERMS_VERSION
  ): Promise<{ consentedAt: string; version: string }> {
    const cleanVersion =
      String(version || CURRENT_TERMS_VERSION).trim().slice(0, 32) || CURRENT_TERMS_VERSION;
    const { rows } = await this.withUserCtx({ userId }, (c) => c.query(
      `UPDATE public.users
       SET dpdp_consent_at = NOW(), dpdp_consent_version = $2
       WHERE id = $1
       RETURNING dpdp_consent_at, dpdp_consent_version`,
      [userId, cleanVersion]
    ));
    return {
      consentedAt: iso(rows[0]?.dpdp_consent_at) || new Date().toISOString(),
      version: String(rows[0]?.dpdp_consent_version || cleanVersion),
    };
  }

  async setUserDisabled(userId: string, disabled: boolean): Promise<void> {
    await this.withUserCtx({ userId }, (c) => c.query(
      'UPDATE public.users SET disabled_at = CASE WHEN $2 THEN NOW() ELSE NULL END WHERE id = $1',
      [userId, disabled]
    ));
  }

  async deleteUserAccount(userId: string): Promise<{
    deleted: boolean;
    blockedReason?: string;
    deletionScheduledFor?: string;
    purgedSoloTenantIds?: string[];
    revokedApiKeysCount?: number;
    purgedBackupsCount?: number;
  }> {
    const user = await this.getUserById(userId);
    if (!user) return { deleted: false, blockedReason: 'User not found.' };

    const memberships = await this.listUserTenants(userId);
    const soloTenantsToSoftDelete: TenantRecord[] = [];
    for (const m of memberships) {
      if (m.role === 'OWNER') {
        const orgMembers = await this.listTenantMembers(m.tenant.id);
        const otherActive = orgMembers.filter((om) => om.userId !== userId && om.status === 'ACTIVE');
        const otherOwners = otherActive.filter((om) => om.role === 'OWNER');
        if (otherActive.length > 0 && otherOwners.length === 0) {
          return {
            deleted: false,
            blockedReason: `Transfer ownership of "${m.tenant.name}" to another team member before deleting your account.`,
          };
        }
        if (otherActive.length === 0) {
          soloTenantsToSoftDelete.push(m.tenant);
        }
      }
    }

    const scheduledFor = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
    const purgedSoloTenantIds: string[] = [];
    let revokedApiKeysCount = 0;
    let purgedBackupsCount = 0;

    for (const t of soloTenantsToSoftDelete) {
      await this.withTenantTx(t.id, userId, async (c) => {
        await c.query(
          'UPDATE public.tenants SET deleted_at = NOW(), deletion_scheduled_for = $2 WHERE id = $1',
          [t.id, scheduledFor]
        );
        const keyRes = await c.query(
          'UPDATE public.tenant_api_keys SET revoked_at = NOW() WHERE tenant_id = $1 AND revoked_at IS NULL',
          [t.id]
        );
        revokedApiKeysCount += keyRes.rowCount || 0;

        await c.query(
          `UPDATE public.integrations
           SET status = 'INACTIVE',
               credentials_encrypted = '',
               webhook_secret_encrypted = '',
               credentials_mask = '',
               webhook_secret_mask = ''
           WHERE tenant_id = $1`,
          [t.id]
        );

        const bkRes = await c.query(
          'UPDATE public.backups SET deleted_at = NOW() WHERE tenant_id = $1 AND deleted_at IS NULL',
          [t.id]
        );
        purgedBackupsCount += bkRes.rowCount || 0;
      });
      await this.cancelSubscription(t.id, true);
      purgedSoloTenantIds.push(t.id);
    }

    // Cross-tenant: the user's memberships in every tenant are revoked (system role).
    await this.sys.query(
      `UPDATE public.tenant_members SET status = 'REVOKED', deleted_at = NOW() WHERE user_id = $1`,
      [userId]
    );
    await this.withUserCtx({ userId }, (c) => c.query(
      `UPDATE public.users
       SET email = $2, display_name = 'Deleted User', disabled_at = NOW(), revoked_before = NOW(), deleted_at = NOW(), deletion_scheduled_for = $3
       WHERE id = $1`,
      [userId, `deleted+${userId.slice(0, 8)}@redacted.invalid`, scheduledFor]
    ));
    return {
      deleted: true,
      deletionScheduledFor: scheduledFor,
      purgedSoloTenantIds,
      revokedApiKeysCount,
      purgedBackupsCount,
    };
  }

  async exportUserAccountData(userId: string): Promise<AccountExportBundle | null> {
    const user = await this.getUserById(userId);
    if (!user) return null;

    const memberships = await this.listUserTenants(userId);
    const organizations: AccountExportBundle['organizations'] = [];

    for (const m of memberships) {
      const tenantId = m.tenant.id;
      const workspaces = await this.listWorkspaces(tenantId);
      const orders: Array<CanonicalOrderPayload & { workspaceId: string }> = [];
      const reviews: Array<CustomerReviewStored & { workspaceId: string }> = [];

      for (const ws of workspaces) {
        const wsOrders = await this.getRiskIndexOrders(tenantId, ws.id);
        for (const o of wsOrders) {
          orders.push({ ...o, workspaceId: ws.id });
        }
        const wsReviews = await this.listWorkspaceReviews(tenantId, ws.id);
        for (const r of wsReviews) {
          reviews.push({ ...r, workspaceId: ws.id });
        }
      }

      const invoices = await this.listInvoices(tenantId);
      const auditLogs = await this.listAuditLogs(tenantId, 500);
      const backupsSummary = await this.listBackups(tenantId);

      organizations.push({
        tenant: m.tenant,
        workspaces,
        orders,
        reviews,
        invoices,
        auditLogs,
        backupsSummary,
      });
    }

    const { revokedBefore: _r, disabledAt: _d, ...safeUser } = user;
    return {
      exportedAt: new Date().toISOString(),
      termsVersion: user.dpdpConsentVersion || CURRENT_TERMS_VERSION,
      user: safeUser,
      memberships: memberships.map((m) => ({
        tenantId: m.tenant.id,
        tenantName: m.tenant.name,
        tenantSlug: m.tenant.slug,
        role: m.role,
        status: m.status,
      })),
      organizations,
    };
  }

  async purgeTrialRecords(
    input: { claimRetentionDays: number | null; eventRetentionDays: number | null; dryRun?: boolean },
    nowInput: Date = new Date()
  ): Promise<{ claimsPurged: number; eventsPurged: number; dryRun?: boolean }> {
    const DAY_MS = 24 * 60 * 60 * 1000;
    let claimsPurged = 0;
    let eventsPurged = 0;
    // One transaction (system role). Dry run executes the exact same DELETEs and rolls back, so the
    // reported counts are what a real run would delete at this moment.
    const c = await this.sys.connect();
    let broken = false;
    try {
      await c.query('BEGIN');
      if (input.claimRetentionDays) {
        const cutoff = new Date(nowInput.getTime() - input.claimRetentionDays * DAY_MS).toISOString();
        // Only claims whose organisation no longer exists: a live account keeps its own claims.
        const r = await c.query(
          `DELETE FROM public.trial_claims c
           WHERE c.claimed_at < $1::timestamptz
             AND NOT EXISTS (SELECT 1 FROM public.tenants t WHERE t.id = c.tenant_id)`,
          [cutoff]
        );
        claimsPurged = r.rowCount || 0;
      }
      if (input.eventRetentionDays) {
        const cutoff = new Date(nowInput.getTime() - input.eventRetentionDays * DAY_MS).toISOString();
        const r = await c.query('DELETE FROM public.trial_events WHERE occurred_at < $1::timestamptz', [cutoff]);
        eventsPurged = r.rowCount || 0;
      }
      await c.query(input.dryRun ? 'ROLLBACK' : 'COMMIT');
    } catch (err) {
      await c.query('ROLLBACK').catch(() => { broken = true; });
      throw err;
    } finally {
      c.release(broken);
    }
    return { claimsPurged, eventsPurged, dryRun: Boolean(input.dryRun) };
  }

  async purgeRetentionAndSoftDeleted(nowInput: Date = new Date()): Promise<RetentionPurgeSummary> {
    const ranAt = nowInput.toISOString();
    let expiredBackupsPurged = 0;
    let expiredWebhooksPurged = 0;
    let expiredOrdersPurged = 0;
    let expiredAuditLogsPurged = 0;
    let hardDeletedUsers = 0;
    let hardDeletedTenants = 0;
    const purgedFirebaseUids: string[] = [];

    // 1. Apply per-plan and per-tenant retention caps to active tenants
    const { rows: activeTenants } = await this.sys.query(
      `SELECT t.id, t.retention_days_orders, t.retention_days_audit,
              t.retention_days_webhooks, t.retention_days_backups,
              COALESCE(s.plan_id, 'FREE') AS plan_id
       FROM public.tenants t
       LEFT JOIN public.subscriptions s ON s.tenant_id = t.id
       WHERE t.deleted_at IS NULL`
    );

    for (const row of activeTenants) {
      const tenantId = String(row.id);
      const planId = normalizePlanId(row.plan_id);
      const planLimits = SAAS_PLAN_CATALOG[planId].limits;
      const ordersDays = Math.min(Number(row.retention_days_orders || 365), planLimits.maxRetentionDaysOrders);
      const auditDays = Math.min(Number(row.retention_days_audit || 365), planLimits.maxRetentionDaysAudit);
      const webhooksDays = Math.min(Number(row.retention_days_webhooks || 90), planLimits.maxRetentionDaysWebhooks);
      const backupsDays = Math.min(Number(row.retention_days_backups || 90), planLimits.maxRetentionDaysBackups);

      await this.withTenantTx(tenantId, null, async (c) => {
        const bkRes = await c.query(
          `DELETE FROM public.backups
           WHERE tenant_id = $1
             AND (deleted_at IS NOT NULL OR expires_at < $2::timestamptz OR created_at < ($2::timestamptz - ($3 * INTERVAL '1 day')))`,
          [tenantId, ranAt, backupsDays]
        );
        expiredBackupsPurged += bkRes.rowCount || 0;

        const whRes = await c.query(
          `DELETE FROM public.webhook_events
           WHERE tenant_id = $1
             AND received_at < ($2::timestamptz - ($3 * INTERVAL '1 day'))`,
          [tenantId, ranAt, webhooksDays]
        );
        expiredWebhooksPurged += whRes.rowCount || 0;

        const auditRes = await c.query(
          `DELETE FROM public.audit_logs
           WHERE tenant_id = $1
             AND created_at < ($2::timestamptz - ($3 * INTERVAL '1 day'))`,
          [tenantId, ranAt, auditDays]
        );
        expiredAuditLogsPurged += auditRes.rowCount || 0;

        const ordIdxRes = await c.query(
          `DELETE FROM public.risk_index_orders
           WHERE tenant_id = $1
             AND (
               CASE
                 WHEN order_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN order_date::timestamptz
                 ELSE created_at
               END
             ) < ($2::timestamptz - ($3 * INTERVAL '1 day'))`,
          [tenantId, ranAt, ordersDays]
        );
        expiredOrdersPurged += ordIdxRes.rowCount || 0;

        await c.query(
          `DELETE FROM public.orders
           WHERE tenant_id = $1
             AND order_date < ($2::timestamptz - ($3 * INTERVAL '1 day'))::date`,
          [tenantId, ranAt, ordersDays]
        );
      });
    }

    // 2. Hard-purge soft-deleted solo tenants whose 30-day window has elapsed (anonymize GST invoices first)
    const { rows: expiredTenants } = await this.sys.query(
      `SELECT id FROM public.tenants
       WHERE deleted_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL AND deletion_scheduled_for <= $1::timestamptz`,
      [ranAt]
    );
    for (const row of expiredTenants) {
      const tId = String(row.id);
      await this.withTenantTx(tId, null, async (c) => {
        await c.query(
          `UPDATE public.invoices
           SET buyer_snapshot = jsonb_set(COALESCE(buyer_snapshot, '{}'::jsonb), '{billingEmail}', '""'::jsonb, true)
           WHERE tenant_id = $1`,
          [tId]
        );
        const delRes = await c.query('DELETE FROM public.tenants WHERE id = $1', [tId]);
        hardDeletedTenants += delRes.rowCount || 0;
      });
    }

    // 3. Hard-purge soft-deleted users past 30-day window
    const { rows: expiredUsers } = await this.sys.query(
      `SELECT id, firebase_uid FROM public.users
       WHERE deleted_at IS NOT NULL AND deletion_scheduled_for IS NOT NULL AND deletion_scheduled_for <= $1::timestamptz`,
      [ranAt]
    );
    for (const row of expiredUsers) {
      const uId = String(row.id);
      const fbUid = row.firebase_uid ? String(row.firebase_uid) : '';
      if (fbUid) purgedFirebaseUids.push(fbUid);
      const delRes = await this.sys.query('DELETE FROM public.users WHERE id = $1', [uId]);
      hardDeletedUsers += delRes.rowCount || 0;
    }

    return {
      ranAt,
      expiredBackupsPurged,
      expiredWebhooksPurged,
      expiredOrdersPurged,
      expiredAuditLogsPurged,
      hardDeletedUsers,
      hardDeletedTenants,
      purgedFirebaseUids,
    };
  }

  async listUserTenants(userId: string) {
    const { rows } = await this.withUserCtx({ userId }, (c) => c.query(
      `SELECT t.*, tm.role, tm.status
       FROM public.tenant_members tm
       JOIN public.tenants t ON t.id = tm.tenant_id
       WHERE tm.user_id = $1 AND tm.status = 'ACTIVE' AND tm.deleted_at IS NULL AND t.deleted_at IS NULL
       ORDER BY t.created_at ASC`,
      [userId]
    ));
    return rows.map((r) => ({
      tenant: mapTenant(r),
      role: String(r.role) as TenantRole,
      status: String(r.status) as MembershipStatus,
    }));
  }

  async getTenantMembership(tenantId: string, userId: string) {
    const { rows } = await this.withTenantTx(tenantId, userId, (c) => c.query(
      `SELECT t.*, tm.id AS member_id, tm.role, tm.status, tm.email_alerts_opt_in, tm.invited_by, tm.joined_at, u.email, u.display_name
       FROM public.tenants t
       JOIN public.tenant_members tm ON tm.tenant_id = t.id
       JOIN public.users u ON u.id = tm.user_id
       WHERE t.id = $1 AND tm.user_id = $2 AND t.deleted_at IS NULL AND tm.deleted_at IS NULL AND tm.status = 'ACTIVE'
       LIMIT 1`,
      [tenantId, userId]
    ));
    if (!rows[0]) return null;
    const r = rows[0];
    return {
      tenant: mapTenant(r),
      member: {
        id: String(r.member_id),
        tenantId,
        userId,
        email: String(r.email),
        displayName: String(r.display_name),
        role: String(r.role) as TenantRole,
        status: String(r.status) as MembershipStatus,
        emailAlertsOptIn: Boolean(r.email_alerts_opt_in),
        invitedBy: r.invited_by ? String(r.invited_by) : null,
        joinedAt: iso(r.joined_at),
        deletedAt: null,
      },
    };
  }

  async getTenantById(tenantId: string): Promise<TenantRecord | null> {
    const { rows } = await this.withTenantTx(tenantId, null, (c) => c.query(
      'SELECT * FROM public.tenants WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
      [tenantId]
    ));
    return rows[0] ? mapTenant(rows[0]) : null;
  }

  /** Cross-tenant by nature (slug uniqueness, public slug resolution): system role. */
  async getTenantBySlug(slug: string): Promise<TenantRecord | null> {
    const { rows } = await this.sys.query(
      'SELECT * FROM public.tenants WHERE slug = $1 AND deleted_at IS NULL LIMIT 1',
      [slug.trim().toLowerCase()]
    );
    return rows[0] ? mapTenant(rows[0]) : null;
  }

  async createTenant(userId: string, input: { name: string; currency?: string }) {
    const user = await this.getUserById(userId);
    if (!user) throw new Error('User not found.');
    const slugBase = slugify(input.name);
    let slug = slugBase;
    while (await this.getTenantBySlug(slug)) {
      slug = `${slugBase.slice(0, 40)}-${crypto.randomBytes(2).toString('hex')}`;
    }

    // The id is generated here so the tenant context can be set BEFORE the insert (RLS WITH CHECK).
    const newTenantId = crypto.randomUUID();
    return this.withTenantTx(newTenantId, userId, async (client) => {
      const tRes = await client.query(
        `INSERT INTO public.tenants (id, slug, name, owner_user_id, billing_email, default_currency)
         VALUES ($6, $1, $2, $3, $4, $5)
         RETURNING *`,
        [
          slug,
          input.name.trim().slice(0, 100) || 'My Store',
          userId,
          user.email,
          input.currency || 'INR',
          newTenantId,
        ]
      );
      const tenant = mapTenant(tRes.rows[0]);

      await client.query(
        `INSERT INTO public.tenant_members (tenant_id, user_id, role, status, email_alerts_opt_in)
         VALUES ($1, $2, 'OWNER', 'ACTIVE', TRUE)`,
        [tenant.id, userId]
      );

      await client.query(
        `INSERT INTO public.subscriptions (tenant_id, plan_id, billing_cycle, status)
         VALUES ($1, 'FREE', 'MONTHLY', 'ACTIVE')`,
        [tenant.id]
      );

      const wsRes = await client.query(
        `INSERT INTO public.workspaces (tenant_id, name, slug, currency_code)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [tenant.id, tenant.name, slugify(tenant.name), tenant.defaultCurrency]
      );
      return { tenant, workspace: mapWorkspace(wsRes.rows[0]) };
    });
  }

  async updateTenant(
    tenantId: string,
    patch: Partial<
      Pick<
        TenantRecord,
        | 'name'
        | 'requireMfa'
        | 'defaultCurrency'
        | 'retentionDaysOrders'
        | 'retentionDaysAudit'
        | 'retentionDaysWebhooks'
        | 'retentionDaysBackups'
        | 'billingEmail'
        | 'legalName'
        | 'billingAddress'
        | 'billingStateCode'
        | 'billingStateName'
        | 'gstin'
        | 'pan'
      >
    >
  ) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `UPDATE public.tenants
         SET name = COALESCE($2, name),
             require_mfa = COALESCE($3, require_mfa),
             default_currency = COALESCE($4, default_currency),
             retention_days_orders = COALESCE($5, retention_days_orders),
             retention_days_audit = COALESCE($6, retention_days_audit),
             retention_days_webhooks = COALESCE($7, retention_days_webhooks),
             retention_days_backups = COALESCE($8, retention_days_backups),
             billing_email = COALESCE($9, billing_email),
             legal_name = COALESCE($10, legal_name),
             billing_address = COALESCE($11, billing_address),
             billing_state_code = COALESCE($12, billing_state_code),
             billing_state_name = COALESCE($13, billing_state_name),
             gstin = COALESCE($14, gstin),
             pan = COALESCE($15, pan)
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING *`,
        [
          tenantId,
          patch.name ?? null,
          patch.requireMfa ?? null,
          patch.defaultCurrency ?? null,
          patch.retentionDaysOrders ?? null,
          patch.retentionDaysAudit ?? null,
          patch.retentionDaysWebhooks ?? null,
          patch.retentionDaysBackups ?? null,
          patch.billingEmail ?? null,
          patch.legalName ?? null,
          patch.billingAddress ?? null,
          patch.billingStateCode ?? null,
          patch.billingStateName ?? null,
          patch.gstin ?? null,
          patch.pan ?? null,
        ]
      );
      return rows[0] ? mapTenant(rows[0]) : null;
    });
  }

  async listWorkspaces(tenantId: string): Promise<WorkspaceRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.workspaces WHERE tenant_id = $1 AND deleted_at IS NULL ORDER BY created_at ASC',
        [tenantId]
      );
      return rows.map(mapWorkspace);
    });
  }

  async getWorkspace(tenantId: string, workspaceId: string): Promise<WorkspaceRecord | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.workspaces WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1',
        [tenantId, workspaceId]
      );
      return rows[0] ? mapWorkspace(rows[0]) : null;
    });
  }

  async createWorkspace(tenantId: string, input: { name: string; currencyCode?: string }) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const baseSlug = slugify(input.name);
      const slug = `${baseSlug}-${crypto.randomBytes(2).toString('hex')}`;
      const { rows } = await c.query(
        `INSERT INTO public.workspaces (tenant_id, name, slug, currency_code)
         VALUES ($1, $2, $3, $4)
         RETURNING *`,
        [tenantId, input.name.trim().slice(0, 100) || 'Storefront', slug, input.currencyCode || 'INR']
      );
      return mapWorkspace(rows[0]);
    });
  }

  async updateWorkspace(
    tenantId: string,
    workspaceId: string,
    patch: Partial<
      Pick<
        WorkspaceRecord,
        | 'name'
        | 'currencyCode'
        | 'highRiskThreshold'
        | 'rtoAlertThreshold'
        | 'highCodVerifyAmount'
        | 'playbookConfig'
        | 'alertMailConfig'
      >
    >
  ) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `UPDATE public.workspaces
         SET name = COALESCE($3, name),
             currency_code = COALESCE($4, currency_code),
             high_risk_threshold = COALESCE($5, high_risk_threshold),
             rto_alert_threshold = COALESCE($6, rto_alert_threshold),
             high_cod_verify_amount = COALESCE($7, high_cod_verify_amount),
             playbook_config = COALESCE($8::jsonb, playbook_config),
             alert_mail_config = COALESCE($9::jsonb, alert_mail_config)
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING *`,
        [
          tenantId,
          workspaceId,
          patch.name ?? null,
          patch.currencyCode ?? null,
          patch.highRiskThreshold ?? null,
          patch.rtoAlertThreshold ?? null,
          patch.highCodVerifyAmount ?? null,
          patch.playbookConfig ? JSON.stringify(patch.playbookConfig) : null,
          patch.alertMailConfig ? JSON.stringify(patch.alertMailConfig) : null,
        ]
      );
      return rows[0] ? mapWorkspace(rows[0]) : null;
    });
  }

  async deleteWorkspace(tenantId: string, workspaceId: string): Promise<boolean> {
    const active = await this.listWorkspaces(tenantId);
    if (active.length <= 1) {
      throw new Error('Cannot delete the only workspace in an organization.');
    }
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        'UPDATE public.workspaces SET deleted_at = NOW() WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL',
        [tenantId, workspaceId]
      );
      return (rowCount || 0) > 0;
    });
  }

  async listTenantMembers(tenantId: string): Promise<TenantMemberRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `SELECT tm.*, u.email, u.display_name
         FROM public.tenant_members tm
         JOIN public.users u ON u.id = tm.user_id
         WHERE tm.tenant_id = $1 AND tm.deleted_at IS NULL
         ORDER BY tm.joined_at ASC`,
        [tenantId]
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        userId: String(r.user_id),
        email: String(r.email),
        displayName: String(r.display_name),
        role: String(r.role) as TenantRole,
        status: String(r.status) as MembershipStatus,
        emailAlertsOptIn: Boolean(r.email_alerts_opt_in),
        invitedBy: r.invited_by ? String(r.invited_by) : null,
        joinedAt: iso(r.joined_at),
        deletedAt: isoOrNull(r.deleted_at),
      }));
    });
  }

  async getTenantMemberById(tenantId: string, memberId: string): Promise<TenantMemberRecord | null> {
    const all = await this.listTenantMembers(tenantId);
    return all.find((m) => m.id === memberId) ?? null;
  }

  async updateTenantMember(
    tenantId: string,
    memberId: string,
    patch: { role?: TenantRole; status?: MembershipStatus; emailAlertsOptIn?: boolean }
  ) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `UPDATE public.tenant_members
         SET role = COALESCE($3, role),
             status = COALESCE($4, status),
             email_alerts_opt_in = COALESCE($5, email_alerts_opt_in)
         WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL
         RETURNING *`,
        [tenantId, memberId, patch.role ?? null, patch.status ?? null, patch.emailAlertsOptIn ?? null]
      );
      if (!rows[0]) return null;
      return this.getTenantMemberById(tenantId, memberId);
    });
  }

  async removeTenantMember(tenantId: string, memberId: string): Promise<boolean> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        `UPDATE public.tenant_members SET status = 'REVOKED', deleted_at = NOW() WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL`,
        [tenantId, memberId]
      );
      return (rowCount || 0) > 0;
    });
  }

  async listTenantInvitations(tenantId: string): Promise<TenantInvitationRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      await c.query(
        `UPDATE public.tenant_invitations SET status = 'EXPIRED' WHERE tenant_id = $1 AND status = 'PENDING' AND expires_at < NOW()`,
        [tenantId]
      );
      const { rows } = await c.query(
        'SELECT * FROM public.tenant_invitations WHERE tenant_id = $1 ORDER BY created_at DESC',
        [tenantId]
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        email: String(r.email),
        displayName: String(r.display_name || ''),
        role: String(r.role) as Exclude<TenantRole, 'OWNER'>,
        tokenHash: String(r.token_hash),
        status: String(r.status) as TenantInvitationRecord['status'],
        invitedBy: String(r.invited_by),
        expiresAt: iso(r.expires_at),
        acceptedAt: isoOrNull(r.accepted_at),
        revokedAt: isoOrNull(r.revoked_at),
        createdAt: iso(r.created_at),
      }));
    });
  }

  async createTenantInvitation(input: {
    tenantId: string;
    email: string;
    displayName: string;
    role: Exclude<TenantRole, 'OWNER'>;
    tokenHash: string;
    invitedBy: string;
    expiresAt: string;
  }) {
    return this.withTenantTx(input.tenantId, input.invitedBy, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.tenant_invitations (tenant_id, email, display_name, role, token_hash, invited_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          input.tenantId,
          input.email.toLowerCase(),
          input.displayName,
          input.role,
          input.tokenHash,
          input.invitedBy,
          input.expiresAt,
        ]
      );
      const r = rows[0];
      return {
        id: String(r.id),
        tenantId: String(r.tenant_id),
        email: String(r.email),
        displayName: String(r.display_name),
        role: String(r.role) as Exclude<TenantRole, 'OWNER'>,
        tokenHash: String(r.token_hash),
        status: String(r.status) as TenantInvitationRecord['status'],
        invitedBy: String(r.invited_by),
        expiresAt: iso(r.expires_at),
        acceptedAt: null,
        revokedAt: null,
        createdAt: iso(r.created_at),
      };
    });
  }

  async revokeTenantInvitation(tenantId: string, invitationId: string): Promise<boolean> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        `UPDATE public.tenant_invitations SET status = 'REVOKED', revoked_at = NOW() WHERE tenant_id = $1 AND id = $2 AND status = 'PENDING'`,
        [tenantId, invitationId]
      );
      return (rowCount || 0) > 0;
    });
  }

  async acceptTenantInvitation(tokenHash: string, user: UserRecord) {
    // Pre-tenant lookup by hashed token: system role.
    const { rows } = await this.sys.query(
      'SELECT * FROM public.tenant_invitations WHERE token_hash = $1 LIMIT 1',
      [tokenHash]
    );
    const inv = rows[0];
    if (!inv) throw new Error('Invitation token is invalid.');
    if (inv.status !== 'PENDING') throw new Error(`Invitation is ${String(inv.status).toLowerCase()}.`);
    if (new Date(inv.expires_at).getTime() < Date.now()) {
      await this.sys.query(`UPDATE public.tenant_invitations SET status = 'EXPIRED' WHERE id = $1`, [
        inv.id,
      ]);
      throw new Error('Invitation has expired.');
    }
    if (String(inv.email).toLowerCase() !== user.email.toLowerCase()) {
      throw new Error('Signed-in email does not match this invitation.');
    }
    const tenantId = String(inv.tenant_id);
    return this.withTenantTx(tenantId, user.id, async (c) => {
      await c.query(
        `UPDATE public.tenant_invitations SET status = 'ACCEPTED', accepted_at = NOW() WHERE id = $1`,
        [inv.id]
      );
      await c.query(
        `INSERT INTO public.tenant_members (tenant_id, user_id, role, status, invited_by)
         VALUES ($1, $2, $3, 'ACTIVE', $4)
         ON CONFLICT (tenant_id, user_id) DO UPDATE SET role = EXCLUDED.role, status = 'ACTIVE', deleted_at = NULL`,
        [tenantId, user.id, inv.role, inv.invited_by]
      );
      const membership = await this.getTenantMembership(tenantId, user.id);
      if (!membership) throw new Error('Failed to resolve accepted membership.');
      return membership;
    });
  }

  async listTenantApiKeys(tenantId: string): Promise<TenantApiKeyRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.tenant_api_keys WHERE tenant_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC',
        [tenantId]
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workspaceId: String(r.workspace_id),
        name: String(r.name),
        keyPrefix: String(r.key_prefix),
        keyHash: String(r.key_hash),
        scopes: (r.scopes as string[]) || ['risk:check'],
        lastUsedAt: isoOrNull(r.last_used_at),
        revokedAt: isoOrNull(r.revoked_at),
        createdAt: iso(r.created_at),
      }));
    });
  }

  async createTenantApiKey(input: {
    tenantId: string;
    workspaceId: string;
    name: string;
    keyPrefix: string;
    keyHash: string;
    scopes: string[];
    createdBy: string;
  }) {
    return this.withTenantTx(input.tenantId, input.createdBy, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.tenant_api_keys (tenant_id, workspace_id, name, key_prefix, key_hash, scopes, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING *`,
        [
          input.tenantId,
          input.workspaceId,
          input.name,
          input.keyPrefix,
          input.keyHash,
          input.scopes,
          input.createdBy,
        ]
      );
      const r = rows[0];
      return {
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workspaceId: String(r.workspace_id),
        name: String(r.name),
        keyPrefix: String(r.key_prefix),
        keyHash: String(r.key_hash),
        scopes: (r.scopes as string[]) || [],
        lastUsedAt: null,
        revokedAt: null,
        createdAt: iso(r.created_at),
      };
    });
  }

  async revokeTenantApiKey(tenantId: string, keyId: string): Promise<boolean> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        'UPDATE public.tenant_api_keys SET revoked_at = NOW() WHERE tenant_id = $1 AND id = $2 AND revoked_at IS NULL',
        [tenantId, keyId]
      );
      return (rowCount || 0) > 0;
    });
  }

  /** Pre-tenant lookup by hashed API key: system role. */
  async findActiveApiKeyByHash(keyHash: string) {
    const { rows } = await this.sys.query(
      `SELECT k.*, t.id AS t_id, t.slug AS t_slug, t.name AS t_name, t.owner_user_id AS t_owner,
              t.billing_email AS t_billing_email, t.legal_name AS t_legal_name,
              t.billing_address AS t_billing_address, t.billing_state_code AS t_billing_state_code,
              t.billing_state_name AS t_billing_state_name, t.gstin AS t_gstin, t.pan AS t_pan,
              t.default_currency AS t_currency, t.require_mfa AS t_mfa,
              t.retention_days_orders AS t_ret_orders, t.retention_days_audit AS t_ret_audit,
              t.retention_days_webhooks AS t_ret_webhooks, t.retention_days_backups AS t_ret_backups,
              t.deletion_scheduled_for AS t_del_sched,
              t.created_at AS t_created, t.updated_at AS t_updated,
              w.id AS w_id, w.name AS w_name, w.slug AS w_slug, w.currency_code AS w_currency,
              w.high_risk_threshold AS w_hr, w.rto_alert_threshold AS w_rto, w.high_cod_verify_amount AS w_cod,
              w.playbook_config AS w_pb, w.alert_mail_config AS w_mail, w.created_at AS w_created, w.updated_at AS w_updated
       FROM public.tenant_api_keys k
       JOIN public.tenants t ON t.id = k.tenant_id AND t.deleted_at IS NULL
       JOIN public.workspaces w ON w.id = k.workspace_id AND w.deleted_at IS NULL
       WHERE k.key_hash = $1 AND k.revoked_at IS NULL
       LIMIT 1`,
      [keyHash]
    );
    if (!rows[0]) return null;
    const r = rows[0];
    await this.sys.query('UPDATE public.tenant_api_keys SET last_used_at = NOW() WHERE id = $1', [
      r.id,
    ]);
    return {
      apiKey: {
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workspaceId: String(r.workspace_id),
        name: String(r.name),
        keyPrefix: String(r.key_prefix),
        keyHash: String(r.key_hash),
        scopes: (r.scopes as string[]) || [],
        lastUsedAt: new Date().toISOString(),
        revokedAt: null,
        createdAt: iso(r.created_at),
      },
      tenant: {
        id: String(r.t_id),
        slug: String(r.t_slug),
        name: String(r.t_name),
        ownerUserId: String(r.t_owner),
        billingEmail: String(r.t_billing_email || ''),
        legalName: String(r.t_legal_name || ''),
        billingAddress: String(r.t_billing_address || ''),
        billingStateCode: String(r.t_billing_state_code || ''),
        billingStateName: String(r.t_billing_state_name || ''),
        gstin: String(r.t_gstin || ''),
        pan: String(r.t_pan || ''),
        defaultCurrency: String(r.t_currency || 'INR'),
        requireMfa: Boolean(r.t_mfa),
        retentionDaysOrders: Number(r.t_ret_orders ?? 365),
        retentionDaysAudit: Number(r.t_ret_audit ?? 365),
        retentionDaysWebhooks: Number(r.t_ret_webhooks ?? 90),
        retentionDaysBackups: Number(r.t_ret_backups ?? 90),
        deletedAt: null,
        deletionScheduledFor: isoOrNull(r.t_del_sched),
        createdAt: iso(r.t_created),
        updatedAt: iso(r.t_updated),
      },
      workspace: {
        id: String(r.w_id),
        tenantId: String(r.tenant_id),
        name: String(r.w_name),
        slug: String(r.w_slug),
        currencyCode: String(r.w_currency || 'INR'),
        highRiskThreshold: Number(r.w_hr ?? 50),
        rtoAlertThreshold: Number(r.w_rto ?? 20),
        highCodVerifyAmount: Number(r.w_cod ?? 2500),
        playbookConfig: (r.w_pb as Record<string, unknown>) || {},
        alertMailConfig: (r.w_mail as WorkspaceRecord['alertMailConfig']) || {
          emailAlertsEnabled: true,
          minSeverity: 'high',
          recipients: [],
        },
        deletedAt: null,
        createdAt: iso(r.w_created),
        updatedAt: iso(r.w_updated),
      },
    };
  }

  async listIntegrations(tenantId: string, workspaceId: string): Promise<IntegrationConfigRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.integrations WHERE tenant_id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
        [tenantId, workspaceId]
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workspaceId: String(r.workspace_id),
        provider: String(r.provider) as ConnectorSource,
        status: String(r.status) as IntegrationConfigRecord['status'],
        storeHost: String(r.store_host || ''),
        credentialsEncrypted: String(r.credentials_encrypted || ''),
        webhookSecretEncrypted: String(r.webhook_secret_encrypted || ''),
        credentialsMask: String(r.credentials_mask || ''),
        webhookSecretMask: String(r.webhook_secret_mask || ''),
        lastSyncedAt: isoOrNull(r.last_synced_at),
        lastError: String(r.last_error || ''),
        updatedAt: iso(r.updated_at),
      }));
    });
  }

  async getIntegration(
    tenantId: string,
    workspaceId: string,
    provider: ConnectorSource
  ): Promise<IntegrationConfigRecord | null> {
    const all = await this.listIntegrations(tenantId, workspaceId);
    return all.find((i) => i.provider === provider) ?? null;
  }

  async upsertIntegration(input: Omit<IntegrationConfigRecord, 'id' | 'updatedAt'>) {
    return this.withTenantTx(input.tenantId, null, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.integrations (
          tenant_id, workspace_id, provider, status, store_host,
          credentials_encrypted, webhook_secret_encrypted,
          credentials_mask, webhook_secret_mask, last_synced_at, last_error, deleted_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL)
        ON CONFLICT (tenant_id, workspace_id, provider) DO UPDATE SET
          status = EXCLUDED.status,
          store_host = EXCLUDED.store_host,
          credentials_encrypted = EXCLUDED.credentials_encrypted,
          webhook_secret_encrypted = EXCLUDED.webhook_secret_encrypted,
          credentials_mask = EXCLUDED.credentials_mask,
          webhook_secret_mask = EXCLUDED.webhook_secret_mask,
          last_synced_at = EXCLUDED.last_synced_at,
          last_error = EXCLUDED.last_error,
          deleted_at = NULL
        RETURNING *`,
        [
          input.tenantId,
          input.workspaceId,
          input.provider,
          input.status,
          input.storeHost,
          input.credentialsEncrypted,
          input.webhookSecretEncrypted,
          input.credentialsMask,
          input.webhookSecretMask,
          input.lastSyncedAt,
          input.lastError,
        ]
      );
      const r = rows[0];
      return {
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workspaceId: String(r.workspace_id),
        provider: String(r.provider) as ConnectorSource,
        status: String(r.status) as IntegrationConfigRecord['status'],
        storeHost: String(r.store_host || ''),
        credentialsEncrypted: String(r.credentials_encrypted || ''),
        webhookSecretEncrypted: String(r.webhook_secret_encrypted || ''),
        credentialsMask: String(r.credentials_mask || ''),
        webhookSecretMask: String(r.webhook_secret_mask || ''),
        lastSyncedAt: isoOrNull(r.last_synced_at),
        lastError: String(r.last_error || ''),
        updatedAt: iso(r.updated_at),
      };
    });
  }

  async deleteIntegration(
    tenantId: string,
    workspaceId: string,
    provider: ConnectorSource
  ): Promise<boolean> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        'DELETE FROM public.integrations WHERE tenant_id = $1 AND workspace_id = $2 AND provider = $3',
        [tenantId, workspaceId, provider]
      );
      return (rowCount || 0) > 0;
    });
  }

  private mapWebhookEventRow(r: Record<string, unknown>): StoredWebhookEvent {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      workspaceId: r.workspace_id ? String(r.workspace_id) : null,
      source: String(r.source) as ConnectorSource,
      topic: String(r.topic),
      externalEventId: String(r.external_event_id),
      payloadSha256: String(r.payload_sha256),
      verified: Boolean(r.verified),
      signatureNote: String(r.signature_note),
      status: String(r.status) as StoredWebhookEvent['status'],
      retryCount: Number(r.retry_count || 0),
      maxRetries: Number(r.max_retries ?? 5),
      lastError: String(r.last_error || ''),
      ordersProcessed: Number(r.orders_processed || 0),
      summary: String(r.summary || ''),
      orders: (r.normalized_orders as CanonicalOrderPayload[]) || [],
      rawPayload: r.raw_payload ?? undefined,
      nextRetryAt: isoOrNull(r.next_retry_at) || undefined,
      deadLetteredAt: isoOrNull(r.dead_lettered_at),
      receivedAt: iso(r.received_at),
      processedAt: isoOrNull(r.processed_at),
    };
  }

  async recordWebhookEventIdempotent(input: Omit<StoredWebhookEvent, 'id'>) {
    return this.withTenantTx(input.tenantId, null, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.webhook_events (
          tenant_id, workspace_id, source, topic, external_event_id, payload_sha256,
          verified, signature_note, status, retry_count, max_retries, last_error,
          orders_processed, summary, normalized_orders, raw_payload,
          next_retry_at, dead_lettered_at, received_at, processed_at
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16::jsonb,$17,$18,$19,$20)
        ON CONFLICT (tenant_id, source, external_event_id) DO NOTHING
        RETURNING *`,
        [
          input.tenantId,
          input.workspaceId,
          input.source,
          input.topic,
          input.externalEventId,
          input.payloadSha256,
          input.verified,
          input.signatureNote,
          input.status,
          input.retryCount,
          input.maxRetries ?? 5,
          input.lastError,
          input.ordersProcessed,
          input.summary,
          JSON.stringify(input.orders),
          JSON.stringify(input.rawPayload ?? {}),
          input.nextRetryAt || input.receivedAt,
          input.deadLetteredAt ?? null,
          input.receivedAt,
          input.processedAt,
        ]
      );
      if (rows[0]) {
        return {
          inserted: true,
          event: this.mapWebhookEventRow(rows[0] as Record<string, unknown>),
        };
      }
      const existingRes = await c.query(
        'SELECT * FROM public.webhook_events WHERE tenant_id = $1 AND source = $2 AND external_event_id = $3 LIMIT 1',
        [input.tenantId, input.source, input.externalEventId]
      );
      return {
        inserted: false,
        event: this.mapWebhookEventRow(existingRes.rows[0] as Record<string, unknown>),
      };
    });
  }

  async listWebhookEvents(tenantId: string, limit = 100): Promise<StoredWebhookEvent[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.webhook_events WHERE tenant_id = $1 ORDER BY received_at DESC LIMIT $2',
        [tenantId, limit]
      );
      return rows.map((r) => this.mapWebhookEventRow(r as Record<string, unknown>));
    });
  }

  async listDeadLetterWebhookEvents(
    tenantId: string,
    limit = 100
  ): Promise<StoredWebhookEvent[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM public.webhook_events
         WHERE tenant_id = $1 AND status = 'DEAD_LETTER'
         ORDER BY COALESCE(dead_lettered_at, received_at) DESC
         LIMIT $2`,
        [tenantId, limit]
      );
      return rows.map((r) => this.mapWebhookEventRow(r as Record<string, unknown>));
    });
  }

  async getWebhookEvent(tenantId: string, eventId: string): Promise<StoredWebhookEvent | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.webhook_events WHERE tenant_id = $1 AND id = $2 LIMIT 1',
        [tenantId, eventId]
      );
      return rows[0] ? this.mapWebhookEventRow(rows[0] as Record<string, unknown>) : null;
    });
  }

  async claimWebhookJobsBatch(
    workerId: string,
    limit = 20,
    nowIsoInput = new Date().toISOString()
  ): Promise<StoredWebhookEvent[]> {
    // Cross-tenant worker queue: system role.
    const client = await this.sys.connect();
    let brokenConnection = false;
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `WITH next_jobs AS (
           SELECT id
           FROM public.webhook_events
           WHERE status IN ('RECEIVED', 'RETRYING')
             AND next_retry_at <= $1::timestamptz
             AND (locked_at IS NULL OR locked_at < ($1::timestamptz - INTERVAL '60 seconds'))
           ORDER BY next_retry_at ASC, received_at ASC
           FOR UPDATE SKIP LOCKED
           LIMIT $2
         )
         UPDATE public.webhook_events we
         SET locked_at = $1::timestamptz,
             locked_by = $3,
             next_retry_at = ($1::timestamptz + INTERVAL '60 seconds')
         FROM next_jobs
         WHERE we.id = next_jobs.id
         RETURNING we.*`,
        [nowIsoInput, limit, workerId]
      );
      await client.query('COMMIT');
      return rows.map((r) => this.mapWebhookEventRow(r as Record<string, unknown>));
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {
        brokenConnection = true;
      });
      throw err;
    } finally {
      client.release(brokenConnection);
    }
  }

  async requeueWebhookEvent(
    tenantId: string,
    eventId: string
  ): Promise<StoredWebhookEvent | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `UPDATE public.webhook_events
         SET status = 'RECEIVED',
             retry_count = 0,
             last_error = '',
             dead_lettered_at = NULL,
             locked_at = NULL,
             locked_by = '',
             next_retry_at = NOW(),
             processed_at = NULL
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [tenantId, eventId]
      );
      return rows[0] ? this.mapWebhookEventRow(rows[0] as Record<string, unknown>) : null;
    });
  }

  async updateWebhookEventStatus(
    tenantId: string,
    eventId: string,
    patch: Partial<
      Pick<
        StoredWebhookEvent,
        | 'status'
        | 'retryCount'
        | 'lastError'
        | 'processedAt'
        | 'ordersProcessed'
        | 'summary'
        | 'orders'
        | 'nextRetryAt'
        | 'deadLetteredAt'
      >
    >
  ) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const hasDeadLetteredAt = Object.prototype.hasOwnProperty.call(patch, 'deadLetteredAt');
      const hasProcessedAt = Object.prototype.hasOwnProperty.call(patch, 'processedAt');
      const { rows } = await c.query(
        `UPDATE public.webhook_events
         SET status = COALESCE($3, status),
             retry_count = COALESCE($4, retry_count),
             last_error = COALESCE($5, last_error),
             processed_at = CASE WHEN $6 THEN $7::timestamptz ELSE processed_at END,
             orders_processed = COALESCE($8, orders_processed),
             summary = COALESCE($9, summary),
             normalized_orders = COALESCE($10::jsonb, normalized_orders),
             next_retry_at = COALESCE($11::timestamptz, next_retry_at),
             dead_lettered_at = CASE WHEN $12 THEN $13::timestamptz ELSE dead_lettered_at END,
             locked_at = NULL,
             locked_by = ''
         WHERE tenant_id = $1 AND id = $2
         RETURNING *`,
        [
          tenantId,
          eventId,
          patch.status ?? null,
          patch.retryCount ?? null,
          patch.lastError ?? null,
          hasProcessedAt,
          patch.processedAt ?? null,
          patch.ordersProcessed ?? null,
          patch.summary ?? null,
          patch.orders ? JSON.stringify(patch.orders) : null,
          patch.nextRetryAt ?? null,
          hasDeadLetteredAt,
          patch.deadLetteredAt ?? null,
        ]
      );
      return rows[0] ? this.mapWebhookEventRow(rows[0] as Record<string, unknown>) : null;
    });
  }

  async clearWebhookEvents(tenantId: string): Promise<void> {
    await this.withTenantTx(tenantId, null, async (c) => {
      await c.query('DELETE FROM public.webhook_events WHERE tenant_id = $1', [tenantId]);
    });
  }

  async createStreamTicketRecord(input: {
    ticketHash: string;
    userId: string;
    tenantId: string;
    workspaceId: string;
    expiresAt: string;
  }): Promise<void> {
    await this.sys.query('DELETE FROM public.stream_tickets WHERE expires_at <= NOW()');
    await this.sys.query(
      `INSERT INTO public.stream_tickets (ticket_hash, user_id, tenant_id, workspace_id, expires_at)
       VALUES ($1, $2, $3, $4, $5::timestamptz)
       ON CONFLICT (ticket_hash) DO UPDATE SET
         user_id = EXCLUDED.user_id,
         tenant_id = EXCLUDED.tenant_id,
         workspace_id = EXCLUDED.workspace_id,
         expires_at = EXCLUDED.expires_at`,
      [input.ticketHash, input.userId, input.tenantId, input.workspaceId, input.expiresAt]
    );
  }

  async consumeStreamTicketRecord(ticketHash: string): Promise<{
    userId: string;
    tenantId: string;
    workspaceId: string;
  } | null> {
    const { rows } = await this.sys.query(
      `DELETE FROM public.stream_tickets
       WHERE ticket_hash = $1 AND expires_at > NOW()
       RETURNING user_id, tenant_id, workspace_id`,
      [ticketHash]
    );
    const r = rows[0];
    if (!r) return null;
    return {
      userId: String(r.user_id),
      tenantId: String(r.tenant_id),
      workspaceId: String(r.workspace_id),
    };
  }

  async replaceRiskIndexOrders(
    tenantId: string,
    workspaceId: string,
    orders: CanonicalOrderPayload[]
  ): Promise<number> {
    const capped = orders.slice(0, 25000);
    return this.withTenantTx(tenantId, null, async (c) => {
      await c.query(
        'DELETE FROM public.risk_index_orders WHERE tenant_id = $1 AND workspace_id = $2',
        [tenantId, workspaceId]
      );
      for (const o of capped) {
        await c.query(
          `INSERT INTO public.risk_index_orders (
            tenant_id, workspace_id, external_order_id, order_date, external_customer_id,
            phone_digits, address_normalized, pincode, payment_mode, order_value,
            order_status, return_flag, refund_flag, return_reason
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          ON CONFLICT (tenant_id, workspace_id, external_order_id) DO UPDATE SET
            order_status = EXCLUDED.order_status,
            return_flag = EXCLUDED.return_flag,
            refund_flag = EXCLUDED.refund_flag,
            return_reason = EXCLUDED.return_reason`,
          [
            tenantId,
            workspaceId,
            o.orderId,
            o.orderDate,
            o.customerId,
            o.phone,
            o.address,
            o.pincode,
            o.paymentMode,
            o.orderValue,
            o.orderStatus,
            o.returnFlag,
            o.refundFlag,
            o.returnReason,
          ]
        );
      }
      return capped.length;
    });
  }

  async getRiskIndexOrders(
    tenantId: string,
    workspaceId: string
  ): Promise<CanonicalOrderPayload[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.risk_index_orders WHERE tenant_id = $1 AND workspace_id = $2',
        [tenantId, workspaceId]
      );
      return rows.map((r) => ({
        orderId: String(r.external_order_id),
        orderDate: String(r.order_date || ''),
        customerId: String(r.external_customer_id || ''),
        phone: String(r.phone_digits || ''),
        address: String(r.address_normalized || ''),
        pincode: String(r.pincode || ''),
        paymentMode: String(r.payment_mode || 'PREPAID') === 'COD' ? 'COD' : 'PREPAID',
        orderValue: Number(r.order_value || 0),
        orderStatus: String(r.order_status || 'Delivered') as CanonicalOrderPayload['orderStatus'],
        returnFlag: Boolean(r.return_flag),
        refundFlag: Boolean(r.refund_flag),
        returnReason: String(r.return_reason || ''),
      }));
    });
  }

  async appendRiskIndexOrders(
    tenantId: string,
    workspaceId: string,
    orders: CanonicalOrderPayload[]
  ): Promise<number> {
    return this.withTenantTx(tenantId, null, async (c) => {
      for (const o of orders) {
        await c.query(
          `INSERT INTO public.risk_index_orders (
            tenant_id, workspace_id, external_order_id, order_date, external_customer_id,
            phone_digits, address_normalized, pincode, payment_mode, order_value,
            order_status, return_flag, refund_flag, return_reason
          )
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
          ON CONFLICT (tenant_id, workspace_id, external_order_id) DO UPDATE SET
            order_status = EXCLUDED.order_status,
            return_flag = EXCLUDED.return_flag,
            refund_flag = EXCLUDED.refund_flag,
            return_reason = EXCLUDED.return_reason`,
          [
            tenantId,
            workspaceId,
            o.orderId,
            o.orderDate,
            o.customerId,
            o.phone,
            o.address,
            o.pincode,
            o.paymentMode,
            o.orderValue,
            o.orderStatus,
            o.returnFlag,
            o.refundFlag,
            o.returnReason,
          ]
        );
      }
      const countRes = await c.query(
        'SELECT COUNT(*)::int AS cnt FROM public.risk_index_orders WHERE tenant_id = $1 AND workspace_id = $2',
        [tenantId, workspaceId]
      );
      return Number(countRes.rows[0]?.cnt || 0);
    });
  }

  async listWorkspaceReviews(
    tenantId: string,
    workspaceId: string
  ): Promise<CustomerReviewStored[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.reviews WHERE tenant_id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
        [tenantId, workspaceId]
      );
      return rows.map((r) => ({
        customerId: String(r.external_customer_id),
        decision: String(r.decision) as CustomerReviewStored['decision'],
        notes: String(r.notes || ''),
        riskScoreAtReview: Number(r.risk_score_at_review || 0),
        updatedAt: iso(r.updated_at),
      }));
    });
  }

  async upsertWorkspaceReview(
    tenantId: string,
    workspaceId: string,
    review: CustomerReviewStored
  ): Promise<CustomerReviewStored> {
    return this.withTenantTx(tenantId, null, async (c) => {
      await c.query(
        `INSERT INTO public.reviews (tenant_id, workspace_id, external_customer_id, decision, notes, risk_score_at_review)
         VALUES ($1,$2,$3,$4,$5,$6)
         ON CONFLICT (tenant_id, workspace_id, external_customer_id) DO UPDATE SET
           decision = EXCLUDED.decision,
           notes = EXCLUDED.notes,
           risk_score_at_review = EXCLUDED.risk_score_at_review`,
        [
          tenantId,
          workspaceId,
          review.customerId,
          review.decision,
          review.notes,
          review.riskScoreAtReview,
        ]
      );
      return review;
    });
  }

  async createBackup(input: {
    tenantId: string;
    workspaceId: string | null;
    createdBy: string | null;
    backupType: BackupType;
    ownerId: string;
    storeName: string;
    payload: WorkspaceBackupPayload;
  }): Promise<BackupDetailRecord> {
    const serialized = JSON.stringify(input.payload);
    const sizeBytes = Buffer.byteLength(serialized, 'utf8');
    const checksum = sha256Hex(serialized);
    const payloadEncrypted = encryptSecret(serialized);
    const recordCounts = {
      orders: Array.isArray(input.payload.orders) ? input.payload.orders.length : 0,
      reviews: input.payload.reviews ? Object.keys(input.payload.reviews).length : 0,
      notifications: Array.isArray(input.payload.notifications)
        ? input.payload.notifications.length
        : 0,
      team: Array.isArray(input.payload.teamMembers) ? input.payload.teamMembers.length : 0,
    };

    return this.withTenantTx(input.tenantId, input.createdBy, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.backups (
          tenant_id, workspace_id, created_by, backup_type, store_name,
          record_counts, size_bytes, checksum_sha256, storage_backend, payload_encrypted
        )
        VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,'postgres_encrypted',$9)
        RETURNING *`,
        [
          input.tenantId,
          input.workspaceId,
          input.createdBy,
          input.backupType,
          input.storeName,
          JSON.stringify(recordCounts),
          sizeBytes,
          checksum,
          payloadEncrypted,
        ]
      );
      const r = rows[0];
      return {
        id: String(r.id),
        tenant_id: String(r.tenant_id),
        workspace_id: r.workspace_id ? String(r.workspace_id) : null,
        backup_type: String(r.backup_type) as BackupType,
        owner_id: input.ownerId,
        store_name: String(r.store_name),
        record_counts: recordCounts,
        size_bytes: Number(r.size_bytes),
        checksum_sha256: String(r.checksum_sha256),
        expires_at: iso(r.expires_at),
        created_at: iso(r.created_at),
        payload: input.payload,
      };
    });
  }

  async listBackups(tenantId: string): Promise<BackupSummaryRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `SELECT id, tenant_id, workspace_id, backup_type, store_name, record_counts, size_bytes, checksum_sha256, expires_at, created_at
         FROM public.backups
         WHERE tenant_id = $1 AND deleted_at IS NULL AND expires_at >= NOW()
         ORDER BY created_at DESC LIMIT 50`,
        [tenantId]
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenant_id: String(r.tenant_id),
        workspace_id: r.workspace_id ? String(r.workspace_id) : null,
        backup_type: String(r.backup_type) as BackupType,
        owner_id: String(r.tenant_id),
        store_name: String(r.store_name),
        record_counts: r.record_counts as BackupSummaryRecord['record_counts'],
        size_bytes: Number(r.size_bytes),
        checksum_sha256: String(r.checksum_sha256),
        expires_at: iso(r.expires_at),
        created_at: iso(r.created_at),
      }));
    });
  }

  async getBackupDetail(tenantId: string, backupId: string): Promise<BackupDetailRecord | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.backups WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL LIMIT 1',
        [tenantId, backupId]
      );
      const r = rows[0];
      if (!r) return null;
      const raw = decryptSecret(String(r.payload_encrypted || ''));
      if (sha256Hex(raw) !== String(r.checksum_sha256)) {
        throw new Error('Backup integrity checksum verification failed.');
      }
      return {
        id: String(r.id),
        tenant_id: String(r.tenant_id),
        workspace_id: r.workspace_id ? String(r.workspace_id) : null,
        backup_type: String(r.backup_type) as BackupType,
        owner_id: String(r.tenant_id),
        store_name: String(r.store_name),
        record_counts: r.record_counts as BackupSummaryRecord['record_counts'],
        size_bytes: Number(r.size_bytes),
        checksum_sha256: String(r.checksum_sha256),
        expires_at: iso(r.expires_at),
        created_at: iso(r.created_at),
        payload: JSON.parse(raw) as WorkspaceBackupPayload,
      };
    });
  }

  async deleteBackup(tenantId: string, backupId: string): Promise<boolean> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        'UPDATE public.backups SET deleted_at = NOW() WHERE tenant_id = $1 AND id = $2 AND deleted_at IS NULL',
        [tenantId, backupId]
      );
      return (rowCount || 0) > 0;
    });
  }

  async recordAuditLog(input: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<AuditLogRecord> {
    return this.withTenantTx(input.tenantId, input.actorUserId, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.audit_logs (
          tenant_id, workspace_id, actor_user_id, actor_label, actor_role,
          action, resource_type, resource_id, detail, ip_hash, request_id
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        RETURNING *`,
        [
          input.tenantId,
          input.workspaceId,
          input.actorUserId,
          input.actorLabel,
          input.actorRole,
          input.action,
          input.resourceType,
          input.resourceId,
          input.detail,
          input.ipHash,
          input.requestId,
        ]
      );
      const r = rows[0];
      return {
        ...input,
        id: String(r.id),
        createdAt: iso(r.created_at),
      };
    });
  }

  async listAuditLogs(tenantId: string, limit = 200): Promise<AuditLogRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.audit_logs WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT $2',
        [tenantId, limit]
      );
      return rows.map((r) => ({
        id: String(r.id),
        tenantId: String(r.tenant_id),
        workspaceId: r.workspace_id ? String(r.workspace_id) : null,
        actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
        actorLabel: String(r.actor_label),
        actorRole: String(r.actor_role),
        action: String(r.action),
        resourceType: String(r.resource_type),
        resourceId: String(r.resource_id),
        detail: String(r.detail),
        ipHash: String(r.ip_hash),
        requestId: String(r.request_id),
        createdAt: iso(r.created_at),
      }));
    });
  }

  async recordEmailDelivery(
    input: Omit<EmailDeliveryLogRecord, 'deliveryId' | 'sentAt'>
  ): Promise<EmailDeliveryLogRecord> {
    return this.withTenantTx(input.tenantId, null, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.email_deliveries (
          tenant_id, recipient_count, recipients_masked, subject, severity,
          provider, delivered, status_note, provider_message_id
        )
        VALUES ($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9)
        RETURNING *`,
        [
          input.tenantId,
          input.recipients.length,
          JSON.stringify(input.recipients),
          input.subject,
          input.severity,
          input.provider,
          input.delivered,
          input.statusNote,
          input.messageId || '',
        ]
      );
      const r = rows[0];
      return {
        ...input,
        deliveryId: String(r.id),
        sentAt: iso(r.sent_at),
      };
    });
  }

  async listEmailDeliveries(tenantId: string, limit = 50): Promise<EmailDeliveryLogRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.email_deliveries WHERE tenant_id = $1 ORDER BY sent_at DESC LIMIT $2',
        [tenantId, limit]
      );
      return rows.map((r) => ({
        deliveryId: String(r.id),
        tenantId: String(r.tenant_id),
        sentAt: iso(r.sent_at),
        recipients: (r.recipients_masked as string[]) || [],
        subject: String(r.subject),
        severity: String(r.severity) as EmailDeliveryLogRecord['severity'],
        provider: String(r.provider) as EmailDeliveryLogRecord['provider'],
        delivered: Boolean(r.delivered),
        statusNote: String(r.status_note),
        messageId: r.provider_message_id ? String(r.provider_message_id) : undefined,
      }));
    });
  }

  async clearEmailDeliveries(tenantId: string): Promise<void> {
    await this.withTenantTx(tenantId, null, async (c) => {
      await c.query('DELETE FROM public.email_deliveries WHERE tenant_id = $1', [tenantId]);
    });
  }

  private mapSubscriptionRow(r: Record<string, unknown>): SubscriptionRecord {
    const scheduledRaw = r.scheduled_plan_id ? normalizePlanId(r.scheduled_plan_id) : null;
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      planId: normalizePlanId(r.plan_id),
      billingCycle: String(r.billing_cycle) as BillingCycle,
      status: String(r.status) as SubscriptionStatus,
      provider: 'razorpay',
      providerCustomerId: String(r.provider_customer_id || ''),
      providerSubscriptionId: String(r.provider_subscription_id || ''),
      providerOrderId: String(r.provider_order_id || ''),
      currentPeriodStart: iso(r.current_period_start),
      currentPeriodEnd: iso(r.current_period_end),
      gracePeriodEndsAt: isoOrNull(r.grace_period_ends_at),
      cancelAtPeriodEnd: Boolean(r.cancel_at_period_end),
      canceledAt: isoOrNull(r.canceled_at),
      scheduledPlanId: scheduledRaw,
      scheduledBillingCycle: r.scheduled_billing_cycle
        ? (String(r.scheduled_billing_cycle) as BillingCycle)
        : null,
      lastBillingEventAt: isoOrNull(r.last_billing_event_at),
      lastBillingEventType: String(r.last_billing_event_type || ''),
      noticesSent:
        r.notices_sent && typeof r.notices_sent === 'object'
          ? (r.notices_sent as Record<string, string>)
          : {},
      updatedAt: iso(r.updated_at),
    };
  }

  private mapCheckoutSessionRow(r: Record<string, unknown>): BillingCheckoutSessionRecord {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      planId: normalizePlanId(r.plan_id),
      billingCycle: String(r.billing_cycle) as BillingCycle,
      currency: (String(r.currency || 'INR') === 'USD' ? 'USD' : 'INR') as 'INR' | 'USD',
      mode: String(r.mode) === 'razorpay' ? 'razorpay' : 'sandbox',
      kind: String(r.kind) === 'order' ? 'order' : 'subscription',
      providerSubscriptionId: String(r.provider_subscription_id || ''),
      providerOrderId: String(r.provider_order_id || ''),
      amountMinor: Number(r.amount_minor || 0),
      prorationCreditMinor: Number(r.proration_credit_minor || 0),
      netAmountMinor: Number(r.net_amount_minor || 0),
      idempotencyKey: String(r.idempotency_key || ''),
      status: String(r.status) as BillingCheckoutSessionRecord['status'],
      createdAt: iso(r.created_at),
      updatedAt: iso(r.updated_at),
    };
  }

  async getSubscriptionAndEntitlements(tenantId: string) {
    return this.withTenantTx(tenantId, null, async (c) => {
      let { rows } = await c.query(
        'SELECT * FROM public.subscriptions WHERE tenant_id = $1 LIMIT 1',
        [tenantId]
      );
      if (!rows[0]) {
        const ins = await c.query(
          `INSERT INTO public.subscriptions (tenant_id, plan_id, billing_cycle, status)
           VALUES ($1, 'FREE', 'MONTHLY', 'ACTIVE') RETURNING *`,
          [tenantId]
        );
        rows = ins.rows;
      }
      let sub = this.mapSubscriptionRow(rows[0] as Record<string, unknown>);
      const computedBefore = computeEntitlementsSnapshot(sub);

      if (
        sub.planId !== 'FREE' &&
        computedBefore.effectivePlanId === 'FREE' &&
        sub.status !== 'CANCELED' &&
        sub.status !== 'EXPIRED' &&
        sub.status !== 'HALTED' &&
        sub.status !== 'COMPLETED' &&
        sub.status !== 'AUTHENTICATED'
      ) {
        const nextStatus: SubscriptionStatus = sub.cancelAtPeriodEnd ? 'CANCELED' : 'EXPIRED';
        const upd = await c.query(
          `UPDATE public.subscriptions
           SET status = $2, plan_id = 'FREE', grace_period_ends_at = NULL,
               canceled_at = CASE WHEN $2 = 'CANCELED' THEN COALESCE(canceled_at, NOW()) ELSE canceled_at END
           WHERE tenant_id = $1
           RETURNING *`,
          [tenantId, nextStatus]
        );
        if (upd.rows[0]) {
          sub = this.mapSubscriptionRow(upd.rows[0] as Record<string, unknown>);
        }
      }

      const computed = computeEntitlementsSnapshot(sub);
      return {
        subscription: sub,
        entitlements: computed.entitlements,
      };
    });
  }

  async findSubscriptionByProviderId(
    providerSubscriptionId?: string,
    providerOrderId?: string
  ): Promise<SubscriptionRecord | null> {
    const subId = String(providerSubscriptionId || '').trim();
    const ordId = String(providerOrderId || '').trim();
    if (!subId && !ordId) return null;
    const { rows } = await this.sys.query(
      `SELECT * FROM public.subscriptions
       WHERE ($1 <> '' AND provider_subscription_id = $1)
          OR ($2 <> '' AND provider_order_id = $2)
       LIMIT 1`,
      [subId, ordId]
    );
    return rows[0] ? this.mapSubscriptionRow(rows[0] as Record<string, unknown>) : null;
  }

  async listAllSubscriptions(): Promise<
    Array<{ subscription: SubscriptionRecord; tenant: TenantRecord }>
  > {
    const { rows } = await this.sys.query(
      `SELECT s.*,
              t.id AS t_id, t.slug AS t_slug, t.name AS t_name, t.owner_user_id AS t_owner,
              t.billing_email AS t_billing_email, t.legal_name AS t_legal_name,
              t.billing_address AS t_billing_address, t.billing_state_code AS t_billing_state_code,
              t.billing_state_name AS t_billing_state_name, t.gstin AS t_gstin, t.pan AS t_pan,
              t.default_currency AS t_currency,
              t.require_mfa AS t_mfa, t.retention_days_orders AS t_ret_orders,
              t.retention_days_audit AS t_ret_audit,
              t.retention_days_webhooks AS t_ret_webhooks,
              t.retention_days_backups AS t_ret_backups,
              t.deletion_scheduled_for AS t_del_sched,
              t.created_at AS t_created, t.updated_at AS t_updated
       FROM public.subscriptions s
       JOIN public.tenants t ON t.id = s.tenant_id AND t.deleted_at IS NULL`
    );
    return rows.map((r) => ({
      subscription: this.mapSubscriptionRow(r as Record<string, unknown>),
      tenant: {
        id: String(r.t_id),
        slug: String(r.t_slug),
        name: String(r.t_name),
        ownerUserId: String(r.t_owner),
        billingEmail: String(r.t_billing_email || ''),
        legalName: String(r.t_legal_name || ''),
        billingAddress: String(r.t_billing_address || ''),
        billingStateCode: String(r.t_billing_state_code || ''),
        billingStateName: String(r.t_billing_state_name || ''),
        gstin: String(r.t_gstin || ''),
        pan: String(r.t_pan || ''),
        defaultCurrency: String(r.t_currency || 'INR'),
        requireMfa: Boolean(r.t_mfa),
        retentionDaysOrders: Number(r.t_ret_orders ?? 365),
        retentionDaysAudit: Number(r.t_ret_audit ?? 365),
        retentionDaysWebhooks: Number(r.t_ret_webhooks ?? 90),
        retentionDaysBackups: Number(r.t_ret_backups ?? 90),
        deletedAt: null,
        deletionScheduledFor: isoOrNull(r.t_del_sched),
        createdAt: iso(r.t_created),
        updatedAt: iso(r.t_updated),
      },
    }));
  }

  async activateSubscriptionPlan(input: {
    tenantId: string;
    planId: SaasPlanId;
    billingCycle: BillingCycle;
    status: SubscriptionStatus;
    providerCustomerId?: string;
    providerSubscriptionId?: string;
    providerOrderId?: string;
    periodStartIso?: string;
    periodEndIso?: string;
    graceEndsIso?: string | null;
    cancelAtPeriodEnd?: boolean;
    canceledAtIso?: string | null;
    scheduledPlanId?: SaasPlanId | null;
    scheduledBillingCycle?: BillingCycle | null;
    lastBillingEventAtIso?: string | null;
    lastBillingEventType?: string;
  }) {
    const defaultDays = input.billingCycle === 'ANNUAL' ? 365 : 30;
    const periodStart = input.periodStartIso || new Date().toISOString();
    const periodEnd =
      input.periodEndIso || new Date(Date.now() + defaultDays * 24 * 60 * 60 * 1000).toISOString();

    return this.withTenantTx(input.tenantId, null, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.subscriptions (
          tenant_id, plan_id, billing_cycle, status,
          provider_customer_id, provider_subscription_id, provider_order_id,
          current_period_start, current_period_end, grace_period_ends_at,
          cancel_at_period_end, canceled_at,
          scheduled_plan_id, scheduled_billing_cycle,
          last_billing_event_at, last_billing_event_type
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        ON CONFLICT (tenant_id) DO UPDATE SET
          plan_id = EXCLUDED.plan_id,
          billing_cycle = EXCLUDED.billing_cycle,
          status = EXCLUDED.status,
          provider_customer_id = COALESCE(NULLIF(EXCLUDED.provider_customer_id,''), public.subscriptions.provider_customer_id),
          provider_subscription_id = COALESCE(NULLIF(EXCLUDED.provider_subscription_id,''), public.subscriptions.provider_subscription_id),
          provider_order_id = COALESCE(NULLIF(EXCLUDED.provider_order_id,''), public.subscriptions.provider_order_id),
          current_period_start = EXCLUDED.current_period_start,
          current_period_end = EXCLUDED.current_period_end,
          grace_period_ends_at = EXCLUDED.grace_period_ends_at,
          cancel_at_period_end = EXCLUDED.cancel_at_period_end,
          canceled_at = EXCLUDED.canceled_at,
          scheduled_plan_id = EXCLUDED.scheduled_plan_id,
          scheduled_billing_cycle = EXCLUDED.scheduled_billing_cycle,
          last_billing_event_at = COALESCE(EXCLUDED.last_billing_event_at, public.subscriptions.last_billing_event_at),
          last_billing_event_type = COALESCE(NULLIF(EXCLUDED.last_billing_event_type,''), public.subscriptions.last_billing_event_type)
        RETURNING *`,
        [
          input.tenantId,
          input.planId,
          input.billingCycle,
          input.status,
          input.providerCustomerId || '',
          input.providerSubscriptionId || '',
          input.providerOrderId || '',
          periodStart,
          periodEnd,
          input.graceEndsIso ?? null,
          input.cancelAtPeriodEnd ?? false,
          input.canceledAtIso ?? null,
          input.scheduledPlanId ?? null,
          input.scheduledBillingCycle ?? null,
          input.lastBillingEventAtIso ?? null,
          input.lastBillingEventType ?? '',
        ]
      );
      return this.mapSubscriptionRow(rows[0] as Record<string, unknown>);
    });
  }

  async cancelSubscription(tenantId: string, immediate: boolean) {
    return this.withTenantTx(tenantId, null, async (c) => {
      if (immediate) {
        const { rows } = await c.query(
          `UPDATE public.subscriptions
           SET plan_id = 'FREE', status = 'CANCELED', grace_period_ends_at = NULL,
               cancel_at_period_end = FALSE, canceled_at = NOW(),
               scheduled_plan_id = NULL, scheduled_billing_cycle = NULL
           WHERE tenant_id = $1
           RETURNING *`,
          [tenantId]
        );
        if (rows[0]) return this.mapSubscriptionRow(rows[0] as Record<string, unknown>);
      } else {
        const { rows } = await c.query(
          `UPDATE public.subscriptions
           SET cancel_at_period_end = TRUE, canceled_at = NOW(),
               scheduled_plan_id = 'FREE', scheduled_billing_cycle = NULL
           WHERE tenant_id = $1
           RETURNING *`,
          [tenantId]
        );
        if (rows[0]) return this.mapSubscriptionRow(rows[0] as Record<string, unknown>);
      }
      const res = await this.getSubscriptionAndEntitlements(tenantId);
      return res.subscription;
    });
  }

  async resumeSubscription(tenantId: string) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.subscriptions WHERE tenant_id = $1 LIMIT 1',
        [tenantId]
      );
      const current = rows[0]
        ? this.mapSubscriptionRow(rows[0] as Record<string, unknown>)
        : null;
      if (
        !current ||
        current.planId === 'FREE' ||
        current.status === 'CANCELED' ||
        current.status === 'EXPIRED'
      ) {
        throw new Error('No active paid subscription available to resume.');
      }
      const upd = await c.query(
        `UPDATE public.subscriptions
         SET cancel_at_period_end = FALSE, canceled_at = NULL,
             scheduled_plan_id = NULL, scheduled_billing_cycle = NULL
         WHERE tenant_id = $1
         RETURNING *`,
        [tenantId]
      );
      return this.mapSubscriptionRow(upd.rows[0] as Record<string, unknown>);
    });
  }

  async schedulePlanChange(
    tenantId: string,
    scheduledPlanId: SaasPlanId | null,
    scheduledBillingCycle: BillingCycle | null
  ) {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `UPDATE public.subscriptions
         SET scheduled_plan_id = $2,
             scheduled_billing_cycle = $3,
             cancel_at_period_end = ($2 = 'FREE'),
             canceled_at = CASE WHEN $2 = 'FREE' THEN NOW() ELSE NULL END
         WHERE tenant_id = $1
         RETURNING *`,
        [tenantId, scheduledPlanId, scheduledBillingCycle]
      );
      if (rows[0]) return this.mapSubscriptionRow(rows[0] as Record<string, unknown>);
      const res = await this.getSubscriptionAndEntitlements(tenantId);
      return res.subscription;
    });
  }

  async startTrial(input: TrialStartInput): Promise<TrialStartOutcome<SubscriptionRecord>> {
    // One retry for lock-order deadlocks / serialisation failures; everything else surfaces.
    for (let attempt = 0; ; attempt += 1) {
      try {
        const row = await this.withTenantTx(input.tenantId, null, (c) => startTrialInTx(c, input));
        return { status: 'STARTED', subscription: this.mapSubscriptionRow(row) };
      } catch (err) {
        if (err instanceof TrialStartRejected) return { status: err.reason };
        const code = (err as { code?: string }).code;
        if (attempt === 0 && (code === '40P01' || code === '40001')) continue;
        throw err;
      }
    }
  }

  async clearSubscriptionNotice(tenantId: string, noticeKey: string): Promise<void> {
    await this.withTenantTx(tenantId, null, async (c) => {
      await c.query(
        `UPDATE public.subscriptions SET notices_sent = COALESCE(notices_sent, '{}'::jsonb) - $2::text WHERE tenant_id = $1`,
        [tenantId, noticeKey]
      );
    });
  }

  async markSubscriptionNoticeSent(
    tenantId: string,
    noticeKey: string,
    sentIso = new Date().toISOString()
  ): Promise<SubscriptionRecord | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `UPDATE public.subscriptions
         SET notices_sent = jsonb_set(COALESCE(notices_sent, '{}'::jsonb), ARRAY[$2], to_jsonb($3::text), true)
         WHERE tenant_id = $1
           AND NOT (COALESCE(notices_sent, '{}'::jsonb) ? $2)
         RETURNING *`,
        [tenantId, noticeKey, sentIso]
      );
      return rows[0] ? this.mapSubscriptionRow(rows[0] as Record<string, unknown>) : null;
    });
  }

  async findPendingCheckoutSession(
    tenantId: string,
    planId: SaasPlanId,
    billingCycle: BillingCycle,
    currency: 'INR' | 'USD',
    idempotencyKey?: string
  ): Promise<BillingCheckoutSessionRecord | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const key = String(idempotencyKey || '').trim();
      if (key) {
        const { rows } = await c.query(
          `SELECT * FROM public.billing_checkout_sessions
           WHERE tenant_id = $1 AND status = 'PENDING' AND idempotency_key = $2
           ORDER BY created_at DESC LIMIT 1`,
          [tenantId, key]
        );
        if (rows[0]) return this.mapCheckoutSessionRow(rows[0] as Record<string, unknown>);
      } else {
        const { rows } = await c.query(
          `SELECT * FROM public.billing_checkout_sessions
           WHERE tenant_id = $1 AND status = 'PENDING'
             AND plan_id = $2 AND billing_cycle = $3 AND currency = $4
             AND created_at > NOW() - INTERVAL '60 seconds'
           ORDER BY created_at DESC LIMIT 1`,
          [tenantId, planId, billingCycle, currency]
        );
        if (rows[0]) return this.mapCheckoutSessionRow(rows[0] as Record<string, unknown>);
      }
      return null;
    });
  }

  async createOrReuseCheckoutSession(input: {
    tenantId: string;
    planId: SaasPlanId;
    billingCycle: BillingCycle;
    currency: 'INR' | 'USD';
    mode: 'razorpay' | 'sandbox';
    kind: 'subscription' | 'order';
    providerSubscriptionId: string;
    providerOrderId: string;
    amountMinor: number;
    prorationCreditMinor: number;
    netAmountMinor: number;
    idempotencyKey?: string;
  }): Promise<{ reused: boolean; session: BillingCheckoutSessionRecord }> {
    const existing = await this.findPendingCheckoutSession(
      input.tenantId,
      input.planId,
      input.billingCycle,
      input.currency,
      input.idempotencyKey
    );
    if (existing) return { reused: true, session: existing };

    return this.withTenantTx(input.tenantId, null, async (c) => {
      const { rows } = await c.query(
        `INSERT INTO public.billing_checkout_sessions (
          tenant_id, plan_id, billing_cycle, currency, mode, kind,
          provider_subscription_id, provider_order_id,
          amount_minor, proration_credit_minor, net_amount_minor, idempotency_key, status
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'PENDING')
        RETURNING *`,
        [
          input.tenantId,
          input.planId,
          input.billingCycle,
          input.currency,
          input.mode,
          input.kind,
          input.providerSubscriptionId,
          input.providerOrderId,
          input.amountMinor,
          input.prorationCreditMinor,
          input.netAmountMinor,
          String(input.idempotencyKey || '').trim(),
        ]
      );
      return {
        reused: false,
        session: this.mapCheckoutSessionRow(rows[0] as Record<string, unknown>),
      };
    });
  }

  async getCheckoutSessionByProviderId(
    providerId: string
  ): Promise<BillingCheckoutSessionRecord | null> {
    const clean = String(providerId || '').trim();
    if (!clean) return null;
    const { rows } = await this.sys.query(
      `SELECT * FROM public.billing_checkout_sessions
       WHERE provider_subscription_id = $1 OR provider_order_id = $1
       ORDER BY created_at DESC LIMIT 1`,
      [clean]
    );
    return rows[0] ? this.mapCheckoutSessionRow(rows[0] as Record<string, unknown>) : null;
  }

  async completeCheckoutSession(sessionId: string): Promise<void> {
    await this.sys.query(
      `UPDATE public.billing_checkout_sessions SET status = 'COMPLETED' WHERE id = $1`,
      [sessionId]
    );
  }

  async recordPaymentEventIdempotent(input: Omit<PaymentEventRecord, 'id' | 'processedAt'>) {
    // System role: webhooks are signature-verified and may carry no resolvable tenant (e.g. replays).
    // rtoiq_system may only SELECT/INSERT payment_events (migration 202612100001).
    const c = this.sys;
    {
      const { rows } = await c.query(
        `INSERT INTO public.payment_events (
          tenant_id, provider, provider_event_id, event_type,
          provider_payment_id, provider_order_id, provider_subscription_id,
          amount_minor, currency, signature_verified, status
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        ON CONFLICT (provider_event_id) DO NOTHING
        RETURNING *`,
        [
          input.tenantId,
          input.provider,
          input.providerEventId,
          input.eventType,
          input.providerPaymentId,
          input.providerOrderId,
          input.providerSubscriptionId,
          input.amountMinor,
          input.currency,
          input.signatureVerified,
          input.status,
        ]
      );
      if (rows[0]) {
        return {
          inserted: true,
          event: {
            ...input,
            id: String(rows[0].id),
            processedAt: iso(rows[0].processed_at),
          },
        };
      }
      const existing = await c.query(
        'SELECT * FROM public.payment_events WHERE provider_event_id = $1 LIMIT 1',
        [input.providerEventId]
      );
      const r = existing.rows[0];
      return {
        inserted: false,
        event: {
          id: String(r.id),
          tenantId: r.tenant_id ? String(r.tenant_id) : null,
          provider: 'razorpay' as const,
          providerEventId: String(r.provider_event_id),
          eventType: String(r.event_type),
          providerPaymentId: String(r.provider_payment_id || ''),
          providerOrderId: String(r.provider_order_id || ''),
          providerSubscriptionId: String(r.provider_subscription_id || ''),
          amountMinor: Number(r.amount_minor || 0),
          currency: String(r.currency || 'INR'),
          signatureVerified: Boolean(r.signature_verified),
          status: String(r.status),
          processedAt: iso(r.processed_at),
        },
      };
    }
  }

  private mapInvoiceRow(r: Record<string, unknown>): InvoiceRecord {
    return {
      id: String(r.id),
      tenantId: String(r.tenant_id),
      subscriptionId: r.subscription_id ? String(r.subscription_id) : null,
      documentType: (String(r.document_type || 'INVOICE') === 'CREDIT_NOTE'
        ? 'CREDIT_NOTE'
        : 'INVOICE') as InvoiceRecord['documentType'],
      relatedInvoiceId: r.related_invoice_id ? String(r.related_invoice_id) : null,
      invoiceNumber: String(r.invoice_number),
      financialYear: String(r.financial_year || ''),
      sequenceNumber: Number(r.sequence_number || 0),
      planId: normalizePlanId(r.plan_id),
      billingCycle: String(r.billing_cycle) as BillingCycle,
      subtotalMinor: Number(r.subtotal_minor ?? r.amount_minor ?? 0),
      taxRatePercent: Number(r.tax_rate_percent ?? 0),
      taxType: String(r.tax_type || 'NONE') as InvoiceRecord['taxType'],
      cgstMinor: Number(r.cgst_minor ?? 0),
      sgstMinor: Number(r.sgst_minor ?? 0),
      igstMinor: Number(r.igst_minor ?? 0),
      taxAmountMinor: Number(r.tax_amount_minor ?? 0),
      amountMinor: Number(r.amount_minor),
      currency: String(r.currency),
      sacCode: String(r.sac_code || '998314'),
      lineItems: Array.isArray(r.line_items) ? (r.line_items as InvoiceLineItem[]) : [],
      sellerSnapshot:
        r.seller_snapshot && typeof r.seller_snapshot === 'object'
          ? (r.seller_snapshot as InvoicePartySnapshot)
          : { legalName: '', stateCode: '', gstin: '' },
      buyerSnapshot:
        r.buyer_snapshot && typeof r.buyer_snapshot === 'object'
          ? (r.buyer_snapshot as InvoicePartySnapshot)
          : { legalName: '', stateCode: '', gstin: '' },
      status: String(r.status) as InvoiceRecord['status'],
      providerPaymentId: String(r.provider_payment_id || ''),
      razorpaySubscriptionId: String(r.razorpay_subscription_id || ''),
      razorpayOrderId: String(r.razorpay_order_id || ''),
      pdfStorageBackend: String(r.pdf_storage_backend || 'postgres_encrypted'),
      pdfStorageKey: String(r.pdf_storage_key || ''),
      pdfChecksumSha256: String(r.pdf_checksum_sha256 || ''),
      emailedAt: isoOrNull(r.emailed_at),
      issuedAt: iso(r.issued_at),
      paidAt: isoOrNull(r.paid_at),
    };
  }

  async createInvoice(input: CreateGstInvoiceInput): Promise<InvoiceRecord> {
    const issuedAt = input.issuedAt || new Date().toISOString();
    const financialYear = getIndianFinancialYear(issuedAt);

    return this.withTenantTx(input.tenantId, null, async (c) => {
      const seqRes = await c.query(
        'SELECT public.next_gst_document_sequence($1, $2) AS seq',
        [financialYear, input.documentType]
      );
      const sequenceNumber = Number(seqRes.rows[0]?.seq || 1);
      const invoiceNumber = formatGstDocumentNumber(
        input.invoicePrefix,
        financialYear,
        sequenceNumber,
        input.documentType
      );

      const draft: InvoiceRecord = {
        id: crypto.randomUUID(),
        tenantId: input.tenantId,
        subscriptionId: input.subscriptionId,
        documentType: input.documentType,
        relatedInvoiceId: input.relatedInvoiceId ?? null,
        invoiceNumber,
        financialYear,
        sequenceNumber,
        planId: input.planId,
        billingCycle: input.billingCycle,
        subtotalMinor: input.subtotalMinor,
        taxRatePercent: input.taxRatePercent,
        taxType: input.taxType,
        cgstMinor: input.cgstMinor,
        sgstMinor: input.sgstMinor,
        igstMinor: input.igstMinor,
        taxAmountMinor: input.taxAmountMinor,
        amountMinor: input.amountMinor,
        currency: input.currency,
        sacCode: input.sacCode,
        lineItems: input.lineItems,
        sellerSnapshot: input.sellerSnapshot,
        buyerSnapshot: input.buyerSnapshot,
        status: input.status,
        providerPaymentId: input.providerPaymentId,
        razorpaySubscriptionId: input.razorpaySubscriptionId || '',
        razorpayOrderId: input.razorpayOrderId || '',
        pdfStorageBackend: input.storageDriver,
        pdfStorageKey: '',
        pdfChecksumSha256: '',
        emailedAt: null,
        issuedAt,
        paidAt: input.paidAt,
      };

      const encrypted = encryptInvoicePdf(draft, input.storageDriver);

      const { rows } = await c.query(
        `INSERT INTO public.invoices (
          id, tenant_id, subscription_id, document_type, related_invoice_id,
          invoice_number, financial_year, sequence_number, plan_id, billing_cycle,
          subtotal_minor, tax_rate_percent, tax_type, cgst_minor, sgst_minor, igst_minor,
          tax_amount_minor, amount_minor, currency, sac_code,
          line_items, seller_snapshot, buyer_snapshot, status,
          provider_payment_id, razorpay_subscription_id, razorpay_order_id,
          pdf_storage_backend, pdf_storage_key, pdf_encrypted, pdf_checksum_sha256,
          issued_at, paid_at
        )
        VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,
          $11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
          $21::jsonb,$22::jsonb,$23::jsonb,$24,$25,$26,$27,$28,$29,$30,$31,$32,$33
        )
        RETURNING *`,
        [
          draft.id,
          draft.tenantId,
          draft.subscriptionId,
          draft.documentType,
          draft.relatedInvoiceId,
          draft.invoiceNumber,
          draft.financialYear,
          draft.sequenceNumber,
          draft.planId,
          draft.billingCycle,
          draft.subtotalMinor,
          draft.taxRatePercent,
          draft.taxType,
          draft.cgstMinor,
          draft.sgstMinor,
          draft.igstMinor,
          draft.taxAmountMinor,
          draft.amountMinor,
          draft.currency,
          draft.sacCode,
          JSON.stringify(draft.lineItems),
          JSON.stringify(draft.sellerSnapshot),
          JSON.stringify(draft.buyerSnapshot),
          draft.status,
          draft.providerPaymentId,
          draft.razorpaySubscriptionId,
          draft.razorpayOrderId,
          encrypted.pdfStorageBackend,
          encrypted.pdfStorageKey,
          encrypted.pdfEncrypted,
          encrypted.pdfChecksumSha256,
          draft.issuedAt,
          draft.paidAt,
        ]
      );
      return this.mapInvoiceRow(rows[0] as Record<string, unknown>);
    });
  }

  async getInvoiceById(tenantId: string, invoiceId: string): Promise<InvoiceRecord | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.invoices WHERE tenant_id = $1 AND id = $2 LIMIT 1',
        [tenantId, invoiceId]
      );
      return rows[0] ? this.mapInvoiceRow(rows[0] as Record<string, unknown>) : null;
    });
  }

  async getInvoicePdfBuffer(
    tenantId: string,
    invoiceId: string
  ): Promise<{ invoice: InvoiceRecord; pdfBuffer: Buffer } | null> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.invoices WHERE tenant_id = $1 AND id = $2 LIMIT 1',
        [tenantId, invoiceId]
      );
      if (!rows[0]) return null;
      const r = rows[0] as Record<string, unknown>;
      const invoice = this.mapInvoiceRow(r);
      const pdfEnc = String(r.pdf_encrypted || '');
      const pdfBuffer = pdfEnc
        ? decryptInvoicePdfBuffer(pdfEnc, invoice.pdfChecksumSha256)
        : renderGstInvoicePdfBuffer(invoice);
      return { invoice, pdfBuffer };
    });
  }

  async findInvoiceByPaymentId(
    tenantId: string,
    providerPaymentId: string
  ): Promise<InvoiceRecord | null> {
    const clean = String(providerPaymentId || '').trim();
    if (!clean) return null;
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        `SELECT * FROM public.invoices
         WHERE tenant_id = $1 AND provider_payment_id = $2 AND document_type = 'INVOICE'
         ORDER BY issued_at DESC LIMIT 1`,
        [tenantId, clean]
      );
      return rows[0] ? this.mapInvoiceRow(rows[0] as Record<string, unknown>) : null;
    });
  }

  async markInvoiceEmailed(
    tenantId: string,
    invoiceId: string,
    sentIso = new Date().toISOString()
  ): Promise<void> {
    await this.withTenantTx(tenantId, null, async (c) => {
      await c.query(
        'UPDATE public.invoices SET emailed_at = $3 WHERE tenant_id = $1 AND id = $2',
        [tenantId, invoiceId, sentIso]
      );
    });
  }

  async markInvoiceRefundedByPaymentId(
    tenantId: string,
    providerPaymentId: string
  ): Promise<boolean> {
    if (!providerPaymentId) return false;
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rowCount } = await c.query(
        `UPDATE public.invoices
         SET status = 'REFUNDED'
         WHERE tenant_id = $1 AND provider_payment_id = $2 AND document_type = 'INVOICE'`,
        [tenantId, providerPaymentId]
      );
      return (rowCount || 0) > 0;
    });
  }

  async listInvoices(tenantId: string): Promise<InvoiceRecord[]> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.invoices WHERE tenant_id = $1 ORDER BY issued_at DESC, sequence_number DESC LIMIT 100',
        [tenantId]
      );
      return rows.map((r) => this.mapInvoiceRow(r as Record<string, unknown>));
    });
  }

  async getMonthlyUsage(tenantId: string, periodMonth = currentMonthKey()): Promise<UsageRecord> {
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.usage_records WHERE tenant_id = $1 AND period_month = $2 LIMIT 1',
        [tenantId, periodMonth]
      );
      const r = rows[0];
      return {
        tenantId,
        periodMonth,
        ordersIngested: Number(r?.orders_ingested ?? 0),
        riskChecksExecuted: Number(r?.risk_checks_executed ?? 0),
        webhooksProcessed: Number(r?.webhooks_processed ?? 0),
        emailsSent: Number(r?.emails_sent ?? 0),
        backupsCreated: Number(r?.backups_created ?? 0),
      };
    });
  }

  async consumeQuotaAtomic(
    tenantId: string,
    metric:
      | 'ordersIngested'
      | 'riskChecksExecuted'
      | 'webhooksProcessed'
      | 'emailsSent'
      | 'backupsCreated',
    delta: number,
    limit: number | null,
    periodMonth = currentMonthKey()
  ) {
    const colMap: Record<typeof metric, string> = {
      ordersIngested: 'orders_ingested',
      riskChecksExecuted: 'risk_checks_executed',
      webhooksProcessed: 'webhooks_processed',
      emailsSent: 'emails_sent',
      backupsCreated: 'backups_created',
    };
    const dbMetric = colMap[metric];
    return this.withTenantTx(tenantId, null, async (c) => {
      const { rows } = await c.query(
        'SELECT * FROM public.consume_tenant_quota_atomic($1, $2, $3, $4, $5)',
        [tenantId, periodMonth, dbMetric, delta, limit]
      );
      const r = rows[0];
      return {
        allowed: Boolean(r?.allowed),
        currentUsage: Number(r?.current_usage ?? 0),
        limitValue: r?.limit_value !== null && r?.limit_value !== undefined ? Number(r.limit_value) : null,
      };
    });
  }
}
