import { TRIAL_STARTED_NOTICE_KEY, TrialStartRejected, type TrialStartInput } from './trial.ts';

/** Minimal query surface so the same SQL runs on a pooled pg client and in the DB test harness. */
export interface SqlQueryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number | null }>;
}

/**
 * Starts a trial inside the caller's open transaction. Either everything below happens or nothing:
 *   1. lock the tenant's subscription row (serialises concurrent starts for the same tenant)
 *   2. check eligibility
 *   3. reserve hard identity claims (rejects if another tenant holds any of them); record soft claims
 *   4. switch the subscription to TRIALING and write the one-trial marker
 * Rejections throw TrialStartRejected so the caller's transaction rolls back, including any claims
 * inserted in step 3. Returns the updated subscription row.
 */
export async function startTrialInTx(c: SqlQueryable, input: TrialStartInput): Promise<Record<string, unknown>> {
  await c.query(
    `INSERT INTO public.subscriptions (tenant_id, plan_id, billing_cycle, status)
     VALUES ($1, 'FREE', 'MONTHLY', 'ACTIVE')
     ON CONFLICT (tenant_id) DO NOTHING`,
    [input.tenantId]
  );
  const locked = await c.query('SELECT * FROM public.subscriptions WHERE tenant_id = $1 FOR UPDATE', [input.tenantId]);
  const row = locked.rows[0];
  if (!row) throw new Error('Subscription row missing after insert.');

  const notices = (row.notices_sent && typeof row.notices_sent === 'object'
    ? row.notices_sent
    : JSON.parse(String(row.notices_sent || '{}'))) as Record<string, string>;
  const periodEndMs = Date.parse(String(row.current_period_end));
  if (String(row.status) === 'TRIALING' && Number.isFinite(periodEndMs) && periodEndMs > Date.now()) {
    throw new TrialStartRejected('ALREADY_ACTIVE');
  }
  if (notices[TRIAL_STARTED_NOTICE_KEY]) throw new TrialStartRejected('ALREADY_USED');
  if (String(row.plan_id) !== 'FREE') throw new TrialStartRejected('NOT_ELIGIBLE');

  const primary = Array.from(new Set(input.claimGroups.map((g) => g[0]).filter(Boolean))).sort();
  const everyVariant = Array.from(new Set(input.claimGroups.flat().filter(Boolean)));
  if (primary.length > 0) {
    // Sorted so concurrent transactions take the unique-key locks in the same order (no deadlock).
    await c.query(
      `INSERT INTO public.trial_claims (claim_key, tenant_id)
       SELECT k, $2::uuid FROM unnest($1::text[]) AS k ORDER BY k
       ON CONFLICT (claim_key) DO NOTHING`,
      [primary, input.tenantId]
    );
    // SECURITY DEFINER probe: the tenant runtime role cannot read other tenants' claim rows (RLS),
    // so the cross-tenant check returns only a boolean, and only for the tenant in context.
    const conflict = await c.query(
      `SELECT public.trial_claim_conflict($1::text[], $2::uuid) AS conflict`,
      [everyVariant, input.tenantId]
    );
    if (conflict.rows[0]?.conflict === true) throw new TrialStartRejected('CLAIM_CONFLICT');
  }
  // Soft claims (unproven identifiers) are recorded if free and never reject the start.
  const soft = Array.from(new Set((input.softClaimGroups || []).map((g) => g[0]).filter(Boolean))).sort();
  if (soft.length > 0) {
    await c.query(
      `INSERT INTO public.trial_claims (claim_key, tenant_id)
       SELECT k, $2::uuid FROM unnest($1::text[]) AS k ORDER BY k
       ON CONFLICT (claim_key) DO NOTHING`,
      [soft, input.tenantId]
    );
  }

  const updated = await c.query(
    `UPDATE public.subscriptions
     SET plan_id = $2, billing_cycle = 'MONTHLY', status = 'TRIALING',
         current_period_start = $3::timestamptz, current_period_end = $4::timestamptz,
         grace_period_ends_at = NULL, cancel_at_period_end = FALSE, canceled_at = NULL,
         scheduled_plan_id = NULL, scheduled_billing_cycle = NULL,
         last_billing_event_at = $3::timestamptz, last_billing_event_type = 'trial.started',
         notices_sent = jsonb_set(COALESCE(notices_sent, '{}'::jsonb), ARRAY[$5::text], to_jsonb($6::text), true)
     WHERE tenant_id = $1
     RETURNING *`,
    [input.tenantId, input.planId, input.startIso, input.endIso, TRIAL_STARTED_NOTICE_KEY, input.startIso]
  );
  if (!updated.rows[0]) throw new Error('Trial activation did not update the subscription.');
  // Durable cohort record (outlives the tenant); same transaction, so it exists iff the trial started.
  await c.query(
    `INSERT INTO public.trial_events (tenant_id, event, plan_id, occurred_at, ends_at)
     VALUES ($1, 'started', $2, $3::timestamptz, $4::timestamptz)
     ON CONFLICT (tenant_id, event) DO NOTHING`,
    [input.tenantId, input.planId, input.startIso, input.endIso]
  );
  return updated.rows[0];
}
