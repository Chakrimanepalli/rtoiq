import { beforeEach, describe, expect, it } from 'vitest';
import { maskEmail } from './crypto.ts';
import {
  dispatchAlertEmail,
  getEmailTransportStatus,
  sanitizeEmailList,
} from './emailService.ts';

describe('server emailService alert notifications', () => {
  beforeEach(() => {
    delete process.env.RESEND_API_KEY;
    delete process.env.SMTP_HOST;
    delete process.env.SMTP_USER;
    delete process.env.SMTP_PASS;
    delete process.env.ALERT_FROM_EMAIL;
  });

  it('sanitizes, deduplicates, lowercases, and caps recipient email lists', () => {
    const cleaned = sanitizeEmailList([
      ' OPS@Store.in ',
      'ops@store.in',
      'invalid-email',
      '',
      'Finance@Store.in',
      'viewer@store.in',
    ]);
    expect(cleaned).toEqual(['ops@store.in', 'finance@store.in', 'viewer@store.in']);
  });

  it('reports unconfigured mail transport safely when no env vars are set', () => {
    const status = getEmailTransportStatus();
    expect(status.configured).toBe(false);
    expect(status.provider).toBe('none');
    expect(status.fromEmail).toBe('support@rtoiq.com');
    expect(status.replyToEmail).toBe('support@rtoiq.com');
    expect(status.smtpHost).toBe('');
  });

  it('throws when dispatching to empty or invalid recipients', async () => {
    await expect(
      dispatchAlertEmail({
        tenantId: 'ten_test',
        recipients: ['not-an-email'],
        subject: 'Alert',
        title: 'Test',
        message: 'Hello',
        severity: 'high',
        category: 'risk_spike',
        storeName: 'Test Store',
      })
    ).rejects.toThrow(/valid recipient email/i);
  });

  it('masks recipients and returns safe unconfigured result when no transport env vars are set', async () => {
    const delivery = await dispatchAlertEmail({
      tenantId: 'ten_test',
      recipients: ['ops@urbanloom.in'],
      subject: '[UrbanLoom] High RTO Zone',
      title: 'High RTO Zone',
      message: 'Zone 560001 crossed 35% RTO.',
      severity: 'high',
      category: 'rto_surge',
      storeName: 'UrbanLoom D2C',
      triggeredBy: 'Store Ops (Owner)',
      metricsSummary: {
        totalOrders: 120,
        highRiskCustomers: 4,
        rtoOrders: 18,
        atRiskValueText: 'INR 42,500',
      },
    });

    expect(delivery.tenantId).toBe('ten_test');
    expect(delivery.delivered).toBe(false);
    expect(delivery.provider).toBe('none');
    expect(delivery.recipients).toEqual([maskEmail('ops@urbanloom.in')]);
    expect(delivery.statusNote).toMatch(/RESEND_API_KEY|SMTP/i);
  });
});
