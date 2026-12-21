/**
 * Pure Web-Standard notification dispatcher (compatible with Node 18+ and Cloudflare Workers).
 * Supports Resend HTTP API (RESEND_API_KEY) and/or a generic Edge Function / SMTP relay webhook
 * (NOTIFICATION_WEBHOOK_URL). Gracefully falls back to in-app /admin queue & WhatsApp handoff
 * if no secret is configured or outbound delivery fails — never blocks bookings or exposes secrets.
 */

export interface NotificationEnv {
  RESEND_API_KEY?: string;
  RESEND_FROM_EMAIL?: string;
  NOTIFICATION_WEBHOOK_URL?: string;
  NOTIFICATION_WEBHOOK_SECRET?: string;
}

export interface NotificationReceipt {
  receiptNumber: string;
  clientName: string;
  artistName: string;
  sessionDateTime: string;
  placement: string;
  quotedTotalZar: number;
  depositPercent: number;
  depositPaidZar: number;
  finalBalancePaidZar: number;
  finalPaymentMethod: 'EFT' | 'CASH';
  paidAt: string;
  businessRegNumber?: string;
}

export interface StudioNotificationEvent {
  event:
    | 'booking_requested'
    | 'quote_issued'
    | 'quote_accepted'
    | 'quote_declined'
    | 'deposit_pop_uploaded'
    | 'deposit_approved'
    | 'deposit_rejected'
    | 'final_pop_uploaded'
    | 'disclosure_sent'
    | 'disclosure_acknowledged'
    | 'session_completed'
    | 'healed_photo_submitted'
    | 'password_reset';
  reference: string;
  toAdminEmail?: string;
  toClientEmail?: string;
  subject: string;
  summary: string;
  trackingUrl?: string;
  ctaLabel?: string;
  secondaryUrl?: string;
  secondaryLabel?: string;
  nextSteps?: string[];
  receipt?: NotificationReceipt;
  signedFileUrl?: string | null;
  signedFileLabel?: string | null;
  payload?: Record<string, string | number | boolean | null>;
}

export interface DispatchResult {
  dispatched: boolean;
  channel: 'resend' | 'webhook' | 'in_app_only';
  error?: string;
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHttpUrl(value: string | null | undefined): value is string {
  if (!value) return false;
  return /^https?:\/\//i.test(value.trim());
}

function buildEmailBodies(evt: StudioNotificationEvent): { text: string; html: string } {
  const detailsEntries = evt.payload
    ? Object.entries(evt.payload).filter(([, v]) => v !== null && v !== undefined && String(v) !== '')
    : [];

  const textLines = [
    'RainSmiles Ink (Pty) Ltd',
    'SMILES FORGED IN PAIN · "Even after the storm, rain can still bring smiles"',
    '=========================================================================',
    '',
    evt.summary,
    ...(evt.event === 'password_reset' ? [] : ['', `Tracking Reference: ${evt.reference}`]),
  ];

  for (const [k, v] of detailsEntries) {
    const label = k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
    textLines.push(`${label}: ${String(v)}`);
  }

  if (evt.receipt) {
    const r = evt.receipt;
    textLines.push('');
    textLines.push('OFFICIAL PAYMENT RECEIPT (PAID IN FULL)');
    textLines.push('----------------------------------------');
    textLines.push(`Receipt No: ${r.receiptNumber}`);
    textLines.push(`Client: ${r.clientName}`);
    textLines.push(`Artist: ${r.artistName}`);
    textLines.push(`Session: ${r.sessionDateTime}`);
    textLines.push(`Placement: ${r.placement}`);
    textLines.push(`Total Quoted: R${r.quotedTotalZar.toLocaleString('en-ZA')}.00`);
    textLines.push(`Deposit Paid (${r.depositPercent}%): R${r.depositPaidZar.toLocaleString('en-ZA')}.00`);
    textLines.push(`Final Balance Paid (${r.finalPaymentMethod}): R${r.finalBalancePaidZar.toLocaleString('en-ZA')}.00`);
    textLines.push(`Total Paid: R${r.quotedTotalZar.toLocaleString('en-ZA')}.00 (PAID IN FULL)`);
    textLines.push(`Completed Date: ${r.paidAt}`);
    if (r.businessRegNumber) textLines.push(`Company Reg No: ${r.businessRegNumber}`);
  }

  if (evt.nextSteps && evt.nextSteps.length > 0) {
    textLines.push('');
    textLines.push('WHAT TO DO NEXT:');
    evt.nextSteps.forEach((step, idx) => {
      textLines.push(`${idx + 1}. ${step}`);
    });
  }

  if (evt.signedFileUrl) {
    textLines.push('');
    textLines.push(`${evt.signedFileLabel || 'Secure Attachment (short-lived link)'}: ${evt.signedFileUrl}`);
  }
  if (evt.trackingUrl) {
    textLines.push('');
    textLines.push(`${evt.ctaLabel || 'Open Portal / Status'}: ${evt.trackingUrl}`);
  }
  if (evt.secondaryUrl) {
    textLines.push(`${evt.secondaryLabel || 'More Info'}: ${evt.secondaryUrl}`);
  }
  textLines.push('');
  textLines.push('— RainSmiles Ink (Pty) Ltd · 22 Century Boulevard, Riversands, Midrand');

  const safeRef = escapeHtml(evt.reference);
  const safeSummary = escapeHtml(evt.summary).replace(/\n/g, '<br/>');
  const detailRowsHtml = detailsEntries
    .map(([k, v]) => {
      const label = escapeHtml(
        k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase())
      );
      return `<tr><td style="padding:6px 12px 6px 0;color:#C7B897;font-size:12px;vertical-align:top;">${label}</td><td style="padding:6px 0;color:#F6EFE0;font-size:12px;">${escapeHtml(String(v))}</td></tr>`;
    })
    .join('');

  const receiptHtml = evt.receipt
    ? `<div style="background:#071931;border:1px solid #10B98155;padding:16px;margin:16px 0;">
        <p style="margin:0;color:#34D399;font-size:11px;letter-spacing:0.14em;text-transform:uppercase;font-weight:700;">Official Payment Receipt · Paid in Full</p>
        <p style="margin:4px 0 12px;color:#C7B897;font-size:11px;font-family:monospace;">Receipt No: ${escapeHtml(evt.receipt.receiptNumber)}</p>
        <table style="border-collapse:collapse;width:100%;font-size:12px;">
          <tr><td style="padding:5px 0;color:#C7B897;">Client</td><td style="padding:5px 0;color:#F6EFE0;text-align:right;">${escapeHtml(evt.receipt.clientName)}</td></tr>
          <tr><td style="padding:5px 0;color:#C7B897;">Artist</td><td style="padding:5px 0;color:#F6EFE0;text-align:right;">${escapeHtml(evt.receipt.artistName)}</td></tr>
          <tr><td style="padding:5px 0;color:#C7B897;">Session</td><td style="padding:5px 0;color:#F6EFE0;text-align:right;">${escapeHtml(evt.receipt.sessionDateTime)}</td></tr>
          <tr><td style="padding:5px 0;color:#C7B897;">Placement</td><td style="padding:5px 0;color:#F6EFE0;text-align:right;">${escapeHtml(evt.receipt.placement)}</td></tr>
          <tr style="border-top:1px solid #D4A85733;"><td style="padding:8px 0 4px;color:#C7B897;">Total Quoted</td><td style="padding:8px 0 4px;color:#F6EFE0;text-align:right;font-family:monospace;">R${evt.receipt.quotedTotalZar.toLocaleString('en-ZA')}.00</td></tr>
          <tr><td style="padding:4px 0;color:#C7B897;">Deposit Paid (${evt.receipt.depositPercent}%)</td><td style="padding:4px 0;color:#34D399;text-align:right;font-family:monospace;">R${evt.receipt.depositPaidZar.toLocaleString('en-ZA')}.00</td></tr>
          <tr><td style="padding:4px 0;color:#C7B897;">Final Balance Paid (${escapeHtml(evt.receipt.finalPaymentMethod)})</td><td style="padding:4px 0;color:#34D399;text-align:right;font-family:monospace;">R${evt.receipt.finalBalancePaidZar.toLocaleString('en-ZA')}.00</td></tr>
          <tr style="border-top:1px solid #10B98144;"><td style="padding:8px 0 2px;color:#F6EFE0;font-weight:700;">Total Paid</td><td style="padding:8px 0 2px;color:#34D399;text-align:right;font-family:monospace;font-weight:700;">R${evt.receipt.quotedTotalZar.toLocaleString('en-ZA')}.00</td></tr>
          <tr><td style="padding:4px 0 0;color:#C7B897;font-size:11px;">Settled On</td><td style="padding:4px 0 0;color:#C7B897;text-align:right;font-size:11px;">${escapeHtml(evt.receipt.paidAt)}</td></tr>
          ${evt.receipt.businessRegNumber ? `<tr><td style="padding:4px 0 0;color:#C7B897;font-size:11px;">Company Reg No</td><td style="padding:4px 0 0;color:#C7B897;text-align:right;font-size:11px;font-family:monospace;">${escapeHtml(evt.receipt.businessRegNumber)}</td></tr>` : ''}
        </table>
        <p style="margin:10px 0 0;color:#C7B897;font-size:11px;">Please keep this email as your official payment receipt.</p>
      </div>`
    : '';

  const nextStepsHtml =
    evt.nextSteps && evt.nextSteps.length > 0
      ? `<div style="background:#0B1F3D;border-left:3px solid #D4A857;padding:12px 14px;margin:16px 0;">
          <p style="margin:0 0 8px;color:#EED084;font-size:11px;letter-spacing:0.12em;text-transform:uppercase;font-weight:700;">What You Need To Do Next</p>
          <ol style="margin:0;padding-left:18px;color:#F6EFE0;font-size:12px;line-height:1.7;">
            ${evt.nextSteps.map((s) => `<li style="margin-bottom:4px;">${escapeHtml(s)}</li>`).join('')}
          </ol>
        </div>`
      : '';

  const fileLinkHtml = isSafeHttpUrl(evt.signedFileUrl)
    ? `<p style="margin:14px 0 0;"><a href="${escapeHtml(evt.signedFileUrl)}" style="color:#EED084;text-decoration:underline;font-size:12px;">${escapeHtml(evt.signedFileLabel || 'Open Short-Lived Secure Attachment')}</a></p>`
    : evt.signedFileUrl
    ? `<p style="margin:14px 0 0;color:#C7B897;font-size:12px;">${escapeHtml(evt.signedFileLabel || 'Reference path')}: <code style="color:#EED084;">${escapeHtml(evt.signedFileUrl)}</code></p>`
    : '';

  const ctaButtons: string[] = [];
  if (isSafeHttpUrl(evt.trackingUrl)) {
    ctaButtons.push(
      `<a href="${escapeHtml(evt.trackingUrl)}" style="display:inline-block;background:#D4A857;color:#06142B;text-decoration:none;font-weight:700;font-size:12px;padding:10px 18px;border-radius:3px;margin-right:10px;margin-bottom:8px;">${escapeHtml(evt.ctaLabel || 'Open RainSmiles Ink Portal')}</a>`
    );
  }
  if (isSafeHttpUrl(evt.secondaryUrl)) {
    ctaButtons.push(
      `<a href="${escapeHtml(evt.secondaryUrl)}" style="display:inline-block;border:1px solid #D4A85788;color:#EED084;text-decoration:none;font-weight:600;font-size:12px;padding:9px 16px;border-radius:3px;margin-bottom:8px;">${escapeHtml(evt.secondaryLabel || 'Open Client Account')}</a>`
    );
  }
  const ctaHtml = ctaButtons.length > 0 ? `<p style="margin:20px 0 0;">${ctaButtons.join('')}</p>` : '';

  const html = `<!doctype html>
<html>
  <body style="margin:0;padding:24px;background:#051024;font-family:Arial,Helvetica,sans-serif;color:#F6EFE0;">
    <div style="max-width:580px;margin:0 auto;background:#06142B;border:1px solid #D4A85744;padding:26px;">
      <p style="margin:0;color:#D4A857;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;">RainSmiles Ink (Pty) Ltd</p>
      <p style="margin:3px 0 0;color:#C7B897;font-size:10px;letter-spacing:0.12em;">SMILES FORGED IN PAIN · &ldquo;Even after the storm, rain can still bring smiles&rdquo;</p>
      <h2 style="margin:14px 0 12px;color:#EED084;font-size:19px;line-height:1.3;">${escapeHtml(evt.subject)}</h2>
      <p style="margin:0 0 14px;color:#F6EFE0;font-size:13px;line-height:1.65;">${safeSummary}</p>
      ${
        evt.event === 'password_reset'
          ? ''
          : `<div style="background:#0B1F3D;border:1px solid #D4A85733;padding:12px 14px;margin:14px 0;">
        <p style="margin:0 0 4px;color:#D4A857;font-size:10px;letter-spacing:0.14em;text-transform:uppercase;">Booking Reference</p>
        <p style="margin:0;font-family:monospace;font-size:16px;color:#EED084;font-weight:700;">${safeRef}</p>
        ${detailRowsHtml ? `<table style="margin-top:10px;border-collapse:collapse;width:100%;">${detailRowsHtml}</table>` : ''}
      </div>`
      }
      ${receiptHtml}
      ${nextStepsHtml}
      ${fileLinkHtml}
      ${ctaHtml}
      <p style="margin:24px 0 0;padding-top:12px;border-top:1px solid #D4A85722;color:#C7B897;font-size:11px;line-height:1.5;">
        22 Century Boulevard, Riversands, Midrand, 2191 · Thank you for trusting RainSmiles Ink (Pty) Ltd.
      </p>
    </div>
  </body>
</html>`;

  return { text: textLines.join('\n'), html };
}

export async function dispatchStudioNotification(
  env: NotificationEnv,
  evt: StudioNotificationEvent
): Promise<DispatchResult> {
  const webhookUrl = env.NOTIFICATION_WEBHOOK_URL?.trim();
  const resendKey = env.RESEND_API_KEY?.trim();

  if (webhookUrl && /^https?:\/\//i.test(webhookUrl)) {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (env.NOTIFICATION_WEBHOOK_SECRET?.trim()) {
        headers['X-Webhook-Secret'] = env.NOTIFICATION_WEBHOOK_SECRET.trim();
      }
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          ...evt,
          sentAt: new Date().toISOString(),
        }),
      });
      if (res.ok) {
        return { dispatched: true, channel: 'webhook' };
      }
      // If webhook fails and Resend is configured, fall through to Resend
      if (!resendKey) {
        return { dispatched: false, channel: 'webhook', error: `Webhook HTTP ${res.status}` };
      }
    } catch (err) {
      if (!resendKey) {
        return {
          dispatched: false,
          channel: 'webhook',
          error: err instanceof Error ? err.message : 'Webhook failed',
        };
      }
    }
  }

  if (resendKey) {
    const recipients = Array.from(
      new Set(
        [evt.toAdminEmail, evt.toClientEmail]
          .map((e) => (e || '').trim().toLowerCase())
          .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
      )
    );
    if (recipients.length === 0) {
      return { dispatched: false, channel: 'in_app_only' };
    }
    try {
      const from =
        env.RESEND_FROM_EMAIL?.trim() || 'RainSmiles Ink <notifications@rainsmilesink.co.za>';
      const { text, html } = buildEmailBodies(evt);
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: recipients,
          subject: evt.subject,
          text,
          html,
        }),
      });
      if (res.ok) {
        return { dispatched: true, channel: 'resend' };
      }
      const errBody = (await res.json().catch(() => null)) as { message?: string; name?: string } | null;
      const errMsg = errBody?.message ? `Resend HTTP ${res.status}: ${errBody.message}` : `Resend HTTP ${res.status}`;
      console.warn('[notifications] Resend rejected email:', errMsg);
      return { dispatched: false, channel: 'resend', error: errMsg };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Resend failed';
      console.warn('[notifications] Resend request error:', msg);
      return {
        dispatched: false,
        channel: 'resend',
        error: msg,
      };
    }
  }

  return { dispatched: false, channel: 'in_app_only' };
}

export function buildWhatsAppUrl(
  rawNumber: string | undefined,
  message: string
): string | null {
  const digits = String(rawNumber || '').replace(/[^\d]/g, '');
  if (digits.length < 8) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}
