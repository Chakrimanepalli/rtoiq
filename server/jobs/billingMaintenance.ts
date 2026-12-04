import path from 'node:path';
import { dispatchAlertEmail } from '../emailService.ts';
import { logStructured } from '../logger.ts';
import { SAAS_PLAN_CATALOG } from '../plansCatalog.ts';
import { getDataStore } from '../store.ts';
import {
  dueTrialReminders,
  isEndedTrialRow,
  TRIAL_ENDED_NOTICE_KEY,
} from '../trial.ts';
import type { SubscriptionRecord, TenantRecord } from '../types.ts';

const DAY_MS = 24 * 60 * 60 * 1000;
const GRACE_DAYS_DEFAULT = 7;

export interface BillingMaintenanceSummary {
  scanned: number;
  downgradedToFree: number;
  appliedScheduledDowngrades: number;
  noticesSent: {
    renewalUpcoming: number;
    paymentFailed: number;
    graceEnding: number;
    downgraded: number;
  };
  trial: {
    remindersSent: number;
    trialsEnded: number;
    /** Tenants skipped after an unexpected error during trial processing (retried on the next run). */
    errors: number;
  };
}

async function sendIdempotentLifecycleNotice(params: {
  tenant: TenantRecord;
  subscription: SubscriptionRecord;
  noticeKey: string;
  subject: string;
  title: string;
  message: string;
  severity: 'high' | 'medium' | 'info';
  auditAction: string;
  nowIso: string;
  /**
   * Trial notices only: if the email throws or the provider reports a failed delivery, release the
   * marker so the next run retries. Existing notices keep their original at-most-once behaviour.
   */
  retryOnFailure?: boolean;
}): Promise<boolean> {
  const store = getDataStore();
  const marked = await store.markSubscriptionNoticeSent(
    params.tenant.id,
    params.noticeKey,
    params.nowIso
  );
  if (!marked) {
    return false;
  }

  const recipient = String(params.tenant.billingEmail || '').trim();
  if (recipient) {
    let failed = false;
    try {
      const result = await dispatchAlertEmail({
        tenantId: params.tenant.id,
        recipients: [recipient],
        subject: params.subject,
        title: params.title,
        message: params.message,
        severity: params.severity,
        category: 'billing',
        storeName: params.tenant.name,
        triggeredBy: 'Billing Maintenance Worker',
      });
      await store.recordEmailDelivery(result);
      // provider 'none' means email is not configured: nothing to retry.
      if (params.retryOnFailure && !result.delivered && result.provider !== 'none') failed = true;
    } catch (err) {
      if (!params.retryOnFailure) throw err;
      failed = true;
      logStructured('warn', 'billing.trial.notice_email_failed', {
        tenantId: params.tenant.id,
        noticeKey: params.noticeKey,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (failed) {
      await store.clearSubscriptionNotice(params.tenant.id, params.noticeKey);
      return false;
    }
  }

  await store.recordAuditLog({
    tenantId: params.tenant.id,
    workspaceId: null,
    actorUserId: null,
    actorLabel: 'billing_maintenance_job',
    actorRole: 'SYSTEM',
    action: params.auditAction,
    resourceType: 'subscription',
    resourceId: params.subscription.id,
    detail: params.message,
    ipHash: '',
    requestId: params.noticeKey,
  });

  return true;
}

async function sendTrialEndedNotice(
  tenant: TenantRecord,
  subscription: SubscriptionRecord,
  nowIso: string
): Promise<boolean> {
  return sendIdempotentLifecycleNotice({
    tenant,
    subscription,
    noticeKey: TRIAL_ENDED_NOTICE_KEY,
    subject: 'Your RTOIQ free trial has ended',
    title: 'Free trial ended, now on the Free plan',
    message: `Your 14-day trial for ${tenant.name} has ended and the workspace is now on the Free plan. Nothing was deleted and nothing was charged. Upgrade in Billing Settings whenever you are ready to restore Pro limits.`,
    severity: 'info',
    auditAction: 'billing.trial.ended',
    nowIso,
    retryOnFailure: true,
  });
}

/**
 * Daily scheduled billing maintenance worker.
 * Completely idempotent: safe to run multiple times per day without double-downgrades or duplicate emails.
 */
export async function runBillingMaintenance(
  nowInput: Date = new Date()
): Promise<BillingMaintenanceSummary> {
  const store = getDataStore();
  const nowMs = nowInput.getTime();
  const nowIso = nowInput.toISOString();

  const summary: BillingMaintenanceSummary = {
    scanned: 0,
    downgradedToFree: 0,
    appliedScheduledDowngrades: 0,
    noticesSent: {
      renewalUpcoming: 0,
      paymentFailed: 0,
      graceEnding: 0,
      downgraded: 0,
    },
    trial: { remindersSent: 0, trialsEnded: 0, errors: 0 },
  };

  const entries = await store.listAllSubscriptions();
  for (const { subscription: sub, tenant } of entries) {
    summary.scanned += 1;

    const periodEndMs = Date.parse(sub.currentPeriodEnd);
    const graceEndsMs = sub.gracePeriodEndsAt
      ? Date.parse(sub.gracePeriodEndsAt)
      : Number.isFinite(periodEndMs)
      ? periodEndMs + GRACE_DAYS_DEFAULT * DAY_MS
      : NaN;

    const previousPlanName = SAAS_PLAN_CATALOG[sub.planId]?.name || sub.planId;

    // 0. Free trial lifecycle (no payment is ever taken here; nothing is deleted).
    try {
      if (sub.status === 'TRIALING') {
        if (Number.isFinite(periodEndMs) && periodEndMs <= nowMs) {
          // Day 15: move to Free. Data is kept; only plan limits change.
          const endedSub = await store.activateSubscriptionPlan({
            tenantId: tenant.id,
            planId: 'FREE',
            billingCycle: sub.billingCycle,
            status: 'EXPIRED',
            periodStartIso: sub.currentPeriodStart,
            periodEndIso: sub.currentPeriodEnd,
            graceEndsIso: null,
            cancelAtPeriodEnd: false,
            canceledAtIso: null,
            scheduledPlanId: null,
            scheduledBillingCycle: null,
            lastBillingEventAtIso: nowIso,
            lastBillingEventType: 'trial.expired',
          });
          summary.downgradedToFree += 1;
          const sentEnded = await sendTrialEndedNotice(tenant, endedSub, nowIso);
          if (sentEnded) summary.trial.trialsEnded += 1;
        } else {
          const due = dueTrialReminders(sub, nowMs);
          // If the job ran late, send only the most recent reminder and quietly mark the earlier ones.
          for (let i = 0; i < due.length; i += 1) {
            const reminder = due[i];
            if (i < due.length - 1) {
              await store.markSubscriptionNoticeSent(tenant.id, reminder.key, nowIso);
              continue;
            }
            const daysLeft = Math.max(1, Math.ceil((periodEndMs - nowMs) / DAY_MS));
            const sentReminder = await sendIdempotentLifecycleNotice({
              tenant,
              subscription: sub,
              noticeKey: reminder.key,
              subject: `Your RTOIQ free trial ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`,
              title: `Free trial: day ${reminder.day} of 14`,
              message: `Your 14-day RTOIQ trial for ${tenant.name} ends on ${sub.currentPeriodEnd.slice(
                0,
                10
              )} (UTC). Upgrade any time in Billing Settings to keep Pro features. If you do nothing, your workspace moves to the Free plan; your data is kept and you are not charged.`,
              severity: reminder.day === 14 ? 'high' : 'info',
              auditAction: `billing.trial.reminder_day_${reminder.day}`,
              nowIso,
              retryOnFailure: true,
            });
            if (sentReminder) summary.trial.remindersSent += 1;
          }
        }
        continue;
      }

      // Trial already moved to Free on first read after expiry: still send the "ended" email once.
      if (isEndedTrialRow(sub) && !sub.noticesSent[TRIAL_ENDED_NOTICE_KEY]) {
        const sentEnded = await sendTrialEndedNotice(tenant, sub, nowIso);
        if (sentEnded) summary.trial.trialsEnded += 1;
        continue;
      }
    } catch (err) {
      // One tenant's failure must not stop the rest of the run; the next run retries.
      summary.trial.errors += 1;
      logStructured('error', 'billing.trial.maintenance_error', {
        tenantId: tenant.id,
        error: err instanceof Error ? err.message : String(err),
      });
      continue;
    }

    // 1. Apply scheduled downgrade or cancel at period end once periodEndMs has elapsed
    if (
      sub.planId !== 'FREE' &&
      Number.isFinite(periodEndMs) &&
      periodEndMs <= nowMs &&
      (sub.cancelAtPeriodEnd || (sub.scheduledPlanId && sub.scheduledPlanId !== sub.planId))
    ) {
      const targetPlan = sub.scheduledPlanId || 'FREE';
      const targetCycle = sub.scheduledBillingCycle || sub.billingCycle;

      if (targetPlan === 'FREE') {
        await store.activateSubscriptionPlan({
          tenantId: tenant.id,
          planId: 'FREE',
          billingCycle: targetCycle,
          status: 'CANCELED',
          periodStartIso: sub.currentPeriodStart,
          periodEndIso: sub.currentPeriodEnd,
          graceEndsIso: null,
          cancelAtPeriodEnd: false,
          canceledAtIso: sub.canceledAt || nowIso,
          scheduledPlanId: null,
          scheduledBillingCycle: null,
        });
        summary.downgradedToFree += 1;
      } else {
        await store.activateSubscriptionPlan({
          tenantId: tenant.id,
          planId: targetPlan,
          billingCycle: targetCycle,
          status: 'ACTIVE',
          periodStartIso: nowIso,
          periodEndIso: new Date(
            nowMs + (targetCycle === 'ANNUAL' ? 365 : 30) * DAY_MS
          ).toISOString(),
          graceEndsIso: null,
          cancelAtPeriodEnd: false,
          canceledAtIso: null,
          scheduledPlanId: null,
          scheduledBillingCycle: null,
        });
        summary.appliedScheduledDowngrades += 1;
      }

      const sent = await sendIdempotentLifecycleNotice({
        tenant,
        subscription: sub,
        noticeKey: `downgraded:${sub.currentPeriodEnd}`,
        subject: `RTOIQ subscription moved to ${SAAS_PLAN_CATALOG[targetPlan].name}`,
        title: `Plan Changed to ${SAAS_PLAN_CATALOG[targetPlan].name}`,
        message: `Your ${previousPlanName} subscription period ended on ${sub.currentPeriodEnd.slice(
          0,
          10
        )} and your workspace is now on ${SAAS_PLAN_CATALOG[targetPlan].name}.`,
        severity: 'info',
        auditAction: 'billing.maintenance.downgraded',
        nowIso,
      });
      if (sent) summary.noticesSent.downgraded += 1;
      continue;
    }

    // 2. Expire grace period or overdue unpaid renewal -> downgrade to FREE
    const isGraceState =
      sub.status === 'GRACE_PERIOD' || sub.status === 'PAST_DUE' || sub.status === 'PENDING';
    const isOverdueActive =
      sub.planId !== 'FREE' &&
      sub.status === 'ACTIVE' &&
      !sub.cancelAtPeriodEnd &&
      Number.isFinite(graceEndsMs) &&
      graceEndsMs <= nowMs;

    if (
      sub.planId !== 'FREE' &&
      ((isGraceState && Number.isFinite(graceEndsMs) && graceEndsMs <= nowMs) || isOverdueActive)
    ) {
      await store.activateSubscriptionPlan({
        tenantId: tenant.id,
        planId: 'FREE',
        billingCycle: sub.billingCycle,
        status: 'EXPIRED',
        periodStartIso: sub.currentPeriodStart,
        periodEndIso: sub.currentPeriodEnd,
        graceEndsIso: null,
        cancelAtPeriodEnd: false,
        canceledAtIso: sub.canceledAt,
        scheduledPlanId: null,
        scheduledBillingCycle: null,
      });
      summary.downgradedToFree += 1;

      const sent = await sendIdempotentLifecycleNotice({
        tenant,
        subscription: sub,
        noticeKey: `downgraded:${sub.gracePeriodEndsAt || sub.currentPeriodEnd}`,
        subject: `RTOIQ subscription downgraded to Free tier`,
        title: 'Subscription Downgraded to Free Tier',
        message: `Your ${previousPlanName} grace period has expired and your workspace was downgraded to Free (500 orders/month). Update payment in Billing Settings anytime to restore paid features.`,
        severity: 'high',
        auditAction: 'billing.maintenance.expired_downgraded',
        nowIso,
      });
      if (sent) summary.noticesSent.downgraded += 1;
      continue;
    }

    // 3. Payment failed notice + Grace ending soon (<= 48 hours remaining)
    if (sub.planId !== 'FREE' && isGraceState) {
      const graceKeySuffix = sub.gracePeriodEndsAt || sub.currentPeriodEnd;
      const sentFailed = await sendIdempotentLifecycleNotice({
        tenant,
        subscription: sub,
        noticeKey: `payment_failed:${graceKeySuffix}`,
        subject: `Action required: payment failed for ${previousPlanName}`,
        title: 'Subscription Payment Failed',
        message: `We could not collect the renewal payment for ${previousPlanName}. Your workspace remains in a grace window until ${String(
          sub.gracePeriodEndsAt || sub.currentPeriodEnd
        ).slice(0, 10)} before moving to Free.`,
        severity: 'high',
        auditAction: 'billing.notice.payment_failed',
        nowIso,
      });
      if (sentFailed) summary.noticesSent.paymentFailed += 1;

      if (
        Number.isFinite(graceEndsMs) &&
        graceEndsMs > nowMs &&
        graceEndsMs - nowMs <= 2 * DAY_MS
      ) {
        const hoursLeft = Math.max(1, Math.ceil((graceEndsMs - nowMs) / (60 * 60 * 1000)));
        const sentGrace = await sendIdempotentLifecycleNotice({
          tenant,
          subscription: sub,
          noticeKey: `grace_ending:${graceKeySuffix}`,
          subject: `Grace period ending in ${hoursLeft}h for ${tenant.name}`,
          title: 'Grace Period Ending Soon',
          message: `Your ${previousPlanName} grace period ends in ~${hoursLeft} hours. Complete payment in Billing Settings to prevent downgrade to Free tier.`,
          severity: 'high',
          auditAction: 'billing.notice.grace_ending',
          nowIso,
        });
        if (sentGrace) summary.noticesSent.graceEnding += 1;
      }
      continue;
    }

    // 4. Renewal upcoming reminder (within 3 days of currentPeriodEnd)
    if (
      sub.planId !== 'FREE' &&
      sub.status === 'ACTIVE' &&
      !sub.cancelAtPeriodEnd &&
      Number.isFinite(periodEndMs) &&
      periodEndMs > nowMs &&
      periodEndMs - nowMs <= 3 * DAY_MS
    ) {
      const sentUpcoming = await sendIdempotentLifecycleNotice({
        tenant,
        subscription: sub,
        noticeKey: `renewal_3d:${sub.currentPeriodEnd}`,
        subject: `Upcoming renewal: RTOIQ ${previousPlanName}`,
        title: 'Subscription Renewal Upcoming',
        message: `Your ${previousPlanName} (${sub.billingCycle}) subscription renews automatically on ${sub.currentPeriodEnd.slice(
          0,
          10
        )}.`,
        severity: 'info',
        auditAction: 'billing.notice.renewal_upcoming',
        nowIso,
      });
      if (sentUpcoming) summary.noticesSent.renewalUpcoming += 1;
    }
  }

  logStructured('info', 'billing.maintenance.completed', { ...summary });
  return summary;
}

const isEntrypoint =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isEntrypoint) {
  runBillingMaintenance()
    .then((summary) => {
      console.log(JSON.stringify({ ok: true, summary }));
      process.exit(0);
    })
    .catch((err) => {
      console.error('Billing maintenance failed:', err);
      process.exit(1);
    });
}
