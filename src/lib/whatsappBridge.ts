import { API_BASE } from './api';
import { authHeaders } from './auth';
import { siteBase } from './invite';
import { digitsOf } from '../../whatsapp-rules.js';

/**
 * The server side of the WhatsApp bridge. A self-hosted OpenWA instance posts
 * each incoming message to the Worker, which matches the sender's number against
 * the roster and logs it in the inbox. The same gateway can also be asked to send
 * one text out, but only when it is wired up — otherwise the app falls back to
 * pasting messages in by hand.
 */
export interface BridgeStatus {
  /** OpenWA's address, key and session are all set on the deployment. */
  configured: boolean;
  /** The webhook's signing secret is set, so deliveries can be accepted. */
  hasSecret: boolean;
  /** The event code this WhatsApp number speaks for. */
  event: string | null;
  session: string | null;
  /** The gateway answered a health check just now. */
  reachable: boolean;
}

/** Where the gateway should post its webhooks. */
export function webhookUrl(): string {
  return `${siteBase()}/api/whatsapp/webhook`;
}

export async function bridgeStatus(): Promise<BridgeStatus> {
  const response = await fetch(`${API_BASE}/api/whatsapp/status`, {
    headers: { ...authHeaders() },
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => null)) as
    | (Partial<BridgeStatus> & { error?: string })
    | null;
  if (!response.ok || !body) {
    throw new Error(body?.error ?? 'Could not read the WhatsApp bridge.');
  }
  return {
    configured: body.configured === true,
    hasSecret: body.hasSecret === true,
    event: body.event ?? null,
    session: body.session ?? null,
    reachable: body.reachable === true,
  };
}

/**
 * Sends one WhatsApp text through the gateway. It is optional: an unconfigured
 * bridge becomes a clear 503 and the caller can keep working by pasting the
 * message in by hand.
 */
export interface SendResult {
  ok: boolean;
  configured: boolean;
  sent?: string | boolean;
  error?: string;
  detail?: string;
}

export async function sendWhatsappMessage(
  to: string,
  text: string,
): Promise<SendResult> {
  const response = await fetch(`${API_BASE}/api/whatsapp/send`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...authHeaders() },
    body: JSON.stringify({ to, text }),
    cache: 'no-store',
  });
  const body = (await response.json().catch(() => null)) as
    | (SendResult & { error?: string })
    | null;
  if (!response.ok || !body) {
    throw new Error(body?.error ?? 'Could not send the WhatsApp message.');
  }
  return {
    ok: body.ok === true,
    configured: body.configured === true,
    sent: body.sent,
    error: body.error ?? undefined,
    detail: body.detail ?? undefined,
  };
}

/** A phone number is sent as digits only, so the same number form used on the
 * roster is sent to the gateway. */
export function sendNumber(raw: string): string {
  const digits = digitsOf(raw);
  if (digits.length < 7) return raw;
  return `+${digits}`;
}
