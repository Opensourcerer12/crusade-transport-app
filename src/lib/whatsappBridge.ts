import { API_BASE } from './api';
import { authHeaders } from './auth';
import { siteBase } from './invite';

/**
 * The server side of the WhatsApp bridge. A self-hosted OpenWA instance posts
 * each incoming message to the Worker, which matches the sender's number against
 * the roster and logs it in the inbox. Nothing here talks to WhatsApp directly;
 * the app only needs to know whether the bridge is wired up.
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
