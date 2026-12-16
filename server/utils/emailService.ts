import * as config from '../config.ts';
import * as store from '../store.ts';
import { nowUtc, toIso } from './helpers.ts';

const EMAIL_PATTERN =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

export class EmailError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EmailError';
  }
}

export function validateEmailAddress(address: string | null | undefined): string {
  const clean = (address || '').trim();
  if (!clean) {
    throw new EmailError('Please enter a recipient email address.');
  }
  if (clean.length > 254 || !EMAIL_PATTERN.test(clean)) {
    throw new EmailError('Please enter a valid email address.');
  }
  return clean;
}

export function brevoConfigured(): boolean {
  return config.brevoEmailConfigured();
}

export async function sendAuthorityEmail(
  emailId: number,
  attachments: Array<{ name: string; buffer: Buffer }> = [],
): Promise<{
  success: boolean;
  message: string;
  provider_message_id: string | null;
  sent_at: string;
}> {
  const email = store.getEmailDraft(emailId);
  if (!email) {
    throw new EmailError('Email draft not found.');
  }
  if (email.status === 'Sent') {
    throw new EmailError('This email has already been sent. Duplicate sending is blocked.');
  }
  if (email.status !== 'Draft' && email.status !== 'Failed') {
    throw new EmailError('This email is not available for sending.');
  }

  if (email.request_type === 'correction') {
    if (email.request_status === 'Pending Review') {
      throw new EmailError('This correction request is waiting for admin review.');
    }
    if (email.request_status !== 'Approved') {
      throw new EmailError('This correction request was not approved for sending.');
    }
    if (email.recipient.trim() !== config.CORRECTION_DEPARTMENT_EMAIL) {
      throw new EmailError(
        'The correction request recipient does not match the configured department address.',
      );
    }
  }

  const recipient = validateEmailAddress(email.recipient);
  const subject = (email.subject || '').trim();
  const body = (email.body || '').trim();
  if (!subject) throw new EmailError('Email subject cannot be empty.');
  if (subject.includes('\r') || subject.includes('\n')) {
    throw new EmailError('Email subject contains invalid characters.');
  }
  if (!body) throw new EmailError('Email message cannot be empty.');
  if (subject.length > 255) throw new EmailError('Email subject is too long.');

  if (!config.brevoEmailConfigured()) {
    throw new EmailError(
      'Brevo is not configured. Check BREVO_API_KEY and EMAIL_SENDER_ADDRESS in your .env file.',
    );
  }

  const encodedAttachments = attachments.map((att) => ({
    name: att.name,
    content: att.buffer.toString('base64'),
  }));

  const payload: Record<string, unknown> = {
    sender: {
      name: config.EMAIL_SENDER_NAME,
      email: config.EMAIL_SENDER_ADDRESS,
    },
    to: [{ email: recipient }],
    subject,
    textContent: body,
  };
  if (encodedAttachments.length > 0) {
    payload.attachment = encodedAttachments;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.BREVO_API_TIMEOUT_MS);

  try {
    const res = await fetch(config.BREVO_API_URL, {
      method: 'POST',
      headers: {
        accept: 'application/json',
        'api-key': config.BREVO_API_KEY,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      let detail = '';
      try {
        const j = (await res.json()) as { message?: string };
        detail = j.message || JSON.stringify(j);
      } catch {
        detail = await res.text();
      }
      const msg = `Brevo rejected the email (HTTP ${res.status}): ${String(detail).slice(0, 1000)}`;
      store.markEmailFailed(emailId, toIso(nowUtc()), msg);
      throw new EmailError(msg);
    }

    let providerMessageId: string | null = null;
    try {
      const result = (await res.json()) as { messageId?: string };
      providerMessageId = result.messageId || null;
    } catch {
      providerMessageId = null;
    }

    const sentAt = toIso(nowUtc());
    store.markEmailSent(emailId, sentAt, providerMessageId);
    return {
      success: true,
      message: 'Email successfully accepted by Brevo.',
      provider_message_id: providerMessageId,
      sent_at: sentAt,
    };
  } catch (err) {
    if (err instanceof EmailError) throw err;
    const isAbort = err instanceof Error && err.name === 'AbortError';
    const msg = isAbort
      ? 'Brevo request timed out. Delivery is uncertain; check Brevo logs before retrying.'
      : 'Could not connect to Brevo. Check your internet connection.';
    store.markEmailFailed(emailId, toIso(nowUtc()), msg);
    throw new EmailError(msg);
  } finally {
    clearTimeout(timer);
  }
}
