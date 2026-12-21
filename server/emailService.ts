import nodemailer from 'nodemailer';
import { maskEmail } from './crypto.ts';
import type { EmailDeliveryLogRecord } from './types.ts';

export type EmailSeverity = 'high' | 'medium' | 'low' | 'info';

export interface AlertEmailRequest {
  tenantId: string;
  recipients: string[];
  subject: string;
  title: string;
  message: string;
  severity: EmailSeverity;
  category: string;
  storeName: string;
  triggeredBy?: string;
  metricsSummary?: {
    totalOrders?: number;
    highRiskCustomers?: number;
    rtoOrders?: number;
    atRiskValueText?: string;
  };
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType: string;
  }>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function sanitizeEmailList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const unique = new Set<string>();
  for (const entry of raw) {
    const clean = String(entry ?? '').trim().toLowerCase();
    if (clean && clean.length <= 254 && EMAIL_RE.test(clean)) {
      unique.add(clean);
    }
    if (unique.size >= 20) break;
  }
  return Array.from(unique);
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function getEmailTransportStatus() {
  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  const smtpHost = String(process.env.SMTP_HOST || '').trim();
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').trim();
  const fromEmail = String(
    process.env.ALERT_FROM_EMAIL || smtpUser || 'support@rtoiq.com'
  ).trim();
  // Replies to any RTOIQ email go to the one monitored inbox.
  const replyToEmail = String(process.env.REPLY_TO_EMAIL || 'support@rtoiq.com').trim();

  const smtpReady = Boolean(smtpHost && smtpUser && smtpPass);
  const resendReady = Boolean(resendKey);

  return {
    configured: resendReady || smtpReady,
    provider: resendReady ? ('resend' as const) : smtpReady ? ('smtp' as const) : ('none' as const),
    fromEmail,
    replyToEmail,
    smtpHost: smtpHost ? smtpHost : '',
  };
}

function buildEmailBodies(req: AlertEmailRequest) {
  const sevUpper = req.severity.toUpperCase();
  const storeSafe = escapeHtml(req.storeName || 'RTOIQ Store');
  const titleSafe = escapeHtml(req.title);
  const messageSafe = escapeHtml(req.message);
  const categorySafe = escapeHtml(req.category || 'system');
  const triggeredBySafe = escapeHtml(req.triggeredBy || 'Automated Risk Monitor');

  const summaryRows = req.metricsSummary
    ? `
      <tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #e4e4e7; color: #52525b; font-size: 12px;">Orders Checked</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #e4e4e7; font-weight: 600; font-size: 12px; text-align: right;">${Number(req.metricsSummary.totalOrders || 0).toLocaleString()}</td>
      </tr>
      <tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #e4e4e7; color: #52525b; font-size: 12px;">High-Risk Buyers</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #e4e4e7; font-weight: 600; font-size: 12px; color: #dc2626; text-align: right;">${Number(req.metricsSummary.highRiskCustomers || 0).toLocaleString()}</td>
      </tr>
      <tr>
        <td style="padding: 8px 12px; border-bottom: 1px solid #e4e4e7; color: #52525b; font-size: 12px;">RTO Orders</td>
        <td style="padding: 8px 12px; border-bottom: 1px solid #e4e4e7; font-weight: 600; font-size: 12px; text-align: right;">${Number(req.metricsSummary.rtoOrders || 0).toLocaleString()}</td>
      </tr>
      ${
        req.metricsSummary.atRiskValueText
          ? `<tr>
               <td style="padding: 8px 12px; color: #52525b; font-size: 12px;">Returns &amp; RTO Exposure</td>
               <td style="padding: 8px 12px; font-weight: 600; font-size: 12px; text-align: right;">${escapeHtml(req.metricsSummary.atRiskValueText)}</td>
             </tr>`
          : ''
      }
    `
    : '';

  const accentColor =
    req.severity === 'high'
      ? '#dc2626'
      : req.severity === 'medium'
      ? '#d97706'
      : '#09090b';

  const html = `
  <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #fafafa; padding: 24px; color: #09090b;">
    <div style="max-width: 560px; margin: 0 auto; background: #ffffff; border: 1px solid #e4e4e7; border-radius: 10px; overflow: hidden;">
      <div style="padding: 18px 22px; border-bottom: 1px solid #e4e4e7; background: #09090b; color: #ffffff;">
        <div style="font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; opacity: 0.75;">RTOIQ &middot; ${storeSafe}</div>
        <div style="font-size: 16px; font-weight: 600; margin-top: 4px;">${titleSafe}</div>
      </div>
      <div style="padding: 20px 22px;">
        <div style="font-size: 12px; font-weight: 600; color: ${accentColor}; margin-bottom: 8px;">
          Severity: ${sevUpper} &middot; Category: ${categorySafe}
        </div>
        <p style="font-size: 14px; line-height: 1.55; color: #27272a; margin: 0 0 16px;">${messageSafe}</p>
        ${
          summaryRows
            ? `<table style="width: 100%; border-collapse: collapse; border: 1px solid #e4e4e7; border-radius: 6px; margin-bottom: 16px;">${summaryRows}</table>`
            : ''
        }
        <div style="font-size: 11px; color: #71717a; border-top: 1px solid #e4e4e7; padding-top: 12px;">
          Triggered by: ${triggeredBySafe} &middot; ${escapeHtml(new Date().toISOString())}
        </div>
      </div>
    </div>
  </div>`;

  const textLines = [
    `[${sevUpper}] RTOIQ — ${req.storeName}`,
    `Alert: ${req.title}`,
    `Category: ${req.category}`,
    '',
    req.message,
  ];
  if (req.metricsSummary) {
    textLines.push(
      '',
      `Orders: ${req.metricsSummary.totalOrders ?? 0}`,
      `High-Risk Buyers: ${req.metricsSummary.highRiskCustomers ?? 0}`,
      `RTO Orders: ${req.metricsSummary.rtoOrders ?? 0}`
    );
    if (req.metricsSummary.atRiskValueText) {
      textLines.push(`Returns & RTO Exposure: ${req.metricsSummary.atRiskValueText}`);
    }
  }
  textLines.push('', `Triggered by: ${req.triggeredBy || 'Automated Risk Monitor'}`);

  return { html, text: textLines.join('\n') };
}

export async function dispatchAlertEmail(
  payload: AlertEmailRequest
): Promise<Omit<EmailDeliveryLogRecord, 'deliveryId' | 'sentAt'>> {
  const recipients = sanitizeEmailList(payload.recipients);
  if (recipients.length === 0) {
    throw new Error('At least one valid recipient email address is required.');
  }

  const maskedRecipients = recipients.map(maskEmail);
  const subject = String(payload.subject || payload.title || 'RTOIQ Alert')
    .trim()
    .slice(0, 200);
  const { html, text } = buildEmailBodies(payload);
  const status = getEmailTransportStatus();

  const resendKey = String(process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          from: status.fromEmail,
          reply_to: status.replyToEmail,
          to: recipients,
          subject,
          html,
          text,
          ...(payload.attachments && payload.attachments.length > 0
            ? {
                attachments: payload.attachments.map((att) => ({
                  filename: att.filename,
                  content: att.content.toString('base64'),
                })),
              }
            : {}),
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { id?: string; message?: string };
      if (!resp.ok) {
        return {
          tenantId: payload.tenantId,
          recipients: maskedRecipients,
          subject,
          severity: payload.severity,
          provider: 'resend',
          delivered: false,
          statusNote: `Resend error (${resp.status}): ${data.message || resp.statusText}`,
        };
      }
      return {
        tenantId: payload.tenantId,
        recipients: maskedRecipients,
        subject,
        severity: payload.severity,
        provider: 'resend',
        delivered: true,
        statusNote: 'Delivered via Resend API',
        messageId: data.id,
      };
    } catch (err) {
      return {
        tenantId: payload.tenantId,
        recipients: maskedRecipients,
        subject,
        severity: payload.severity,
        provider: 'resend',
        delivered: false,
        statusNote: err instanceof Error ? err.message : 'Resend request failed',
      };
    }
  }

  const smtpHost = String(process.env.SMTP_HOST || '').trim();
  const smtpUser = String(process.env.SMTP_USER || '').trim();
  const smtpPass = String(process.env.SMTP_PASS || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 587);
  const smtpSecure =
    String(process.env.SMTP_SECURE || '').trim().toLowerCase() === 'true' || smtpPort === 465;

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpSecure,
        connectionTimeout: 10_000,
        socketTimeout: 10_000,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      const info = await transporter.sendMail({
        from: status.fromEmail,
        replyTo: status.replyToEmail,
        to: recipients.join(', '),
        subject,
        text,
        html,
        ...(payload.attachments && payload.attachments.length > 0
          ? {
              attachments: payload.attachments.map((att) => ({
                filename: att.filename,
                content: att.content,
                contentType: att.contentType,
              })),
            }
          : {}),
      });
      return {
        tenantId: payload.tenantId,
        recipients: maskedRecipients,
        subject,
        severity: payload.severity,
        provider: 'smtp',
        delivered: true,
        statusNote: `Delivered via SMTP (${smtpHost})`,
        messageId: info.messageId,
      };
    } catch (err) {
      return {
        tenantId: payload.tenantId,
        recipients: maskedRecipients,
        subject,
        severity: payload.severity,
        provider: 'smtp',
        delivered: false,
        statusNote: err instanceof Error ? err.message : 'SMTP delivery failed',
      };
    }
  }

  return {
    tenantId: payload.tenantId,
    recipients: maskedRecipients,
    subject,
    severity: payload.severity,
    provider: 'none',
    delivered: false,
    statusNote:
      'Email transport not configured in server environment (set RESEND_API_KEY or SMTP credentials).',
  };
}
