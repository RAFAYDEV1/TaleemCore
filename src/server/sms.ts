import { db } from '../db/index.ts';
import { notifications } from '../db/schema.ts';

export type SmsProviderMode = 'twilio' | 'webhook' | 'builtin';

export interface SmsGatewayStatus {
  providerMode: SmsProviderMode;
  configured: boolean;
  senderLabel: string;
}

export function normalizePhoneE164(raw: string): string | null {
  const cleaned = String(raw || '').replace(/[^\d+]/g, '');
  if (!cleaned) return null;
  if (cleaned.startsWith('+')) {
    return cleaned.length >= 8 && cleaned.length <= 16 ? cleaned : null;
  }
  if (cleaned.startsWith('00') && cleaned.length >= 10) {
    return `+${cleaned.slice(2)}`;
  }
  // Pakistani local mobile format (e.g. 03001234567 -> +923001234567)
  if (cleaned.startsWith('03') && cleaned.length === 11) {
    return `+92${cleaned.slice(1)}`;
  }
  if (cleaned.startsWith('92') && cleaned.length === 12) {
    return `+${cleaned}`;
  }
  if (cleaned.length >= 7 && cleaned.length <= 15) {
    return `+${cleaned}`;
  }
  return null;
}

function isBlockedPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower === '169.254.169.254' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  // Block private IPv4 ranges (10.x, 172.16-31.x, 192.168.x, 127.x, 169.254.x)
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
  }
  return false;
}

function validateWebhookUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isBlockedPrivateHost(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function getSmsGatewayStatus(): SmsGatewayStatus {
  const explicitProvider = String(process.env.SMS_PROVIDER || '').toLowerCase();
  const twilioSid = process.env.TWILIO_ACCOUNT_SID || '';
  const twilioToken = process.env.TWILIO_AUTH_TOKEN || '';
  const twilioFrom = process.env.TWILIO_FROM_NUMBER || '';
  const webhookUrl = process.env.SMS_WEBHOOK_URL || '';

  if ((explicitProvider === 'twilio' || (!explicitProvider && twilioSid)) && twilioSid && twilioToken && twilioFrom) {
    return {
      providerMode: 'twilio',
      configured: true,
      senderLabel: twilioFrom,
    };
  }

  if ((explicitProvider === 'webhook' || (!explicitProvider && webhookUrl)) && validateWebhookUrl(webhookUrl)) {
    return {
      providerMode: 'webhook',
      configured: true,
      senderLabel: new URL(webhookUrl).hostname,
    };
  }

  return {
    providerMode: 'builtin',
    configured: true,
    senderLabel: 'TaleemCore SMS Queue',
  };
}

export interface DispatchSmsParams {
  organizationId: string;
  campusId?: string | null;
  recipientProfileId?: string | null;
  recipientPhone: string;
  recipientName?: string;
  eventCode: string;
  title: string;
  message: string;
}

export interface DispatchSmsResult {
  sent: boolean;
  deliveryStatus: 'delivered' | 'dispatched' | 'failed' | 'invalid_phone';
  normalizedPhone: string | null;
  providerMode: SmsProviderMode;
  error?: string;
}

export async function dispatchSmsNotification(params: DispatchSmsParams): Promise<DispatchSmsResult> {
  const normalizedPhone = normalizePhoneE164(params.recipientPhone);
  const status = getSmsGatewayStatus();
  const cleanTitle = String(params.title || 'School SMS Alert').trim().slice(0, 120);
  const cleanMessage = String(params.message || '').trim().slice(0, 640);
  const label = params.recipientName
    ? `${params.recipientName} (${normalizedPhone || params.recipientPhone})`
    : normalizedPhone || params.recipientPhone;

  if (!normalizedPhone) {
    await db.insert(notifications).values({
      organizationId: params.organizationId,
      campusId: params.campusId || null,
      recipientProfileId: params.recipientProfileId || null,
      recipientLabel: label,
      channel: 'sms',
      deliveryStatus: 'failed',
      eventCode: params.eventCode,
      title: cleanTitle,
      message: `${cleanMessage} [Skipped: invalid phone number]`,
    });
    return {
      sent: false,
      deliveryStatus: 'invalid_phone',
      normalizedPhone: null,
      providerMode: status.providerMode,
      error: 'Invalid phone format',
    };
  }

  let deliveryStatus: 'delivered' | 'dispatched' | 'failed' = 'dispatched';
  let failureReason: string | undefined;

  if (status.providerMode === 'twilio') {
    try {
      const sid = process.env.TWILIO_ACCOUNT_SID!;
      const token = process.env.TWILIO_AUTH_TOKEN!;
      const from = process.env.TWILIO_FROM_NUMBER!;
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const body = new URLSearchParams({
        To: normalizedPhone,
        From: from,
        Body: cleanMessage,
      });
      const resp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          Authorization: `Basic ${auth}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        deliveryStatus = 'delivered';
      } else {
        deliveryStatus = 'failed';
        failureReason = `Twilio HTTP ${resp.status}`;
      }
    } catch (err: any) {
      deliveryStatus = 'failed';
      failureReason = err?.message || 'Twilio network error';
    }
  } else if (status.providerMode === 'webhook') {
    const validatedUrl = validateWebhookUrl(process.env.SMS_WEBHOOK_URL || '');
    if (!validatedUrl) {
      deliveryStatus = 'failed';
      failureReason = 'Invalid SMS webhook URL';
    } else {
      try {
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (process.env.SMS_WEBHOOK_TOKEN) {
          headers.Authorization = `Bearer ${process.env.SMS_WEBHOOK_TOKEN}`;
        }
        const resp = await fetch(validatedUrl.toString(), {
          method: 'POST',
          headers,
          body: JSON.stringify({
            to: normalizedPhone,
            title: cleanTitle,
            message: cleanMessage,
            eventCode: params.eventCode,
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (resp.ok) {
          deliveryStatus = 'delivered';
        } else {
          deliveryStatus = 'failed';
          failureReason = `Webhook HTTP ${resp.status}`;
        }
      } catch (err: any) {
        deliveryStatus = 'failed';
        failureReason = err?.message || 'Webhook network error';
      }
    }
  } else {
    deliveryStatus = 'dispatched';
  }

  await db.insert(notifications).values({
    organizationId: params.organizationId,
    campusId: params.campusId || null,
    recipientProfileId: params.recipientProfileId || null,
    recipientLabel: label,
    channel: 'sms',
    deliveryStatus,
    eventCode: params.eventCode,
    title: cleanTitle,
    message: failureReason ? `${cleanMessage} [${failureReason}]` : cleanMessage,
  });

  return {
    sent: deliveryStatus !== 'failed',
    deliveryStatus,
    normalizedPhone,
    providerMode: status.providerMode,
    error: failureReason,
  };
}

/**
 * Sends ten at a time and reports anyone it could not get to before the serverless time limit.
 * shortcut: no queue, so those are not retried. Add one if schools outgrow about 500 recipients.
 */
export async function dispatchSmsInBatches(list: DispatchSmsParams[], budgetMs = 20_000) {
  const started = Date.now();
  let sent = 0;
  let failed = 0;
  let next = 0;
  for (; next < list.length && Date.now() - started < budgetMs; next += 10) {
    const results = await Promise.all(list.slice(next, next + 10).map((p) => dispatchSmsNotification(p).then((r) => r.sent, () => false)));
    sent += results.filter(Boolean).length;
    failed += results.filter((ok) => !ok).length;
  }
  return { sent, failed, skipped: Math.max(0, list.length - next) };
}
