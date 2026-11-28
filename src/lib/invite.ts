import { API_BASE } from './api';

// An invite is the same 6-character code, carried in a link so nobody has to
// type it. It is kept on the device until the account that followed it is on
// that event, so a link opened before signing in still counts afterwards.
const KEY = 'crusade-transport.invite.v1';
const CODE = /^[A-Z0-9]{6}$/;

/**
 * Where an invite should open. The installed Android app serves its own files
 * from https://localhost, so the link has to point at the deployment instead.
 */
export function siteBase(): string {
  return API_BASE || window.location.origin;
}

export function inviteLink(code: string): string {
  return `${siteBase()}/?join=${code}`;
}

export function inviteText(code: string, eventName: string): string {
  const name = (eventName || '').trim() || 'our crusade';
  return `Join ${name} on Crusade Transport: ${inviteLink(code)}\n\nOpen the link and create an account — an admin will approve you. If the link does not work, the code is ${code}.`;
}

export function loadInvite(): string | null {
  try {
    const saved = (localStorage.getItem(KEY) ?? '').trim().toUpperCase();
    return CODE.test(saved) ? saved : null;
  } catch {
    return null;
  }
}

export function saveInvite(code: string | null): void {
  try {
    if (code) localStorage.setItem(KEY, code);
    else localStorage.removeItem(KEY);
  } catch {
    /* blocked storage: the link still works while the page is open */
  }
}

/**
 * Reads `?join=CODE` (or `#join=CODE`) from the address bar and remembers it,
 * then takes the parameter out so a reload does not ask again.
 */
export function captureInvite(): string | null {
  let code: string | null = null;
  try {
    const url = new URL(window.location.href);
    const query = (url.searchParams.get('join') ?? '').trim().toUpperCase();
    const hash = url.hash.replace(/^#/, '');
    const fromHash = /(?:^|[&;])join=([A-Za-z0-9]{6})/.exec(hash);
    if (CODE.test(query)) code = query;
    else if (fromHash) code = fromHash[1].toUpperCase();

    if (code) {
      saveInvite(code);
      url.searchParams.delete('join');
      if (fromHash) {
        url.hash = hash.replace(/(?:^|[&;])join=[A-Za-z0-9]{6}/, '').replace(/^[&;]/, '');
      }
      window.history.replaceState(null, '', url.toString());
    }
  } catch {
    /* an address bar that cannot be read simply means no invite */
  }
  return code;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the older trick below */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:-1000px;left:0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

export type ShareOutcome = 'shared' | 'cancelled' | 'copied' | 'failed';

/**
 * Offers the invite to whatever can send it — on Android that sheet includes
 * WhatsApp. The Android app's WebView has no share sheet, so there the message
 * is copied instead and the screen says to paste it.
 */
export async function shareInvite(code: string, eventName: string): Promise<ShareOutcome> {
  const link = inviteLink(code);
  const name = (eventName || '').trim() || 'our crusade';
  const nav = navigator as Navigator & {
    share?: (data: { title?: string; text?: string; url?: string }) => Promise<void>;
  };

  if (typeof nav.share === 'function') {
    try {
      await nav.share({
        title: 'Crusade Transport',
        text: `Join ${name} on Crusade Transport. Open the link and create an account — an admin will approve you.`,
        url: link,
      });
      return 'shared';
    } catch (err) {
      // Closing the sheet without picking anything is not a failure.
      if (err instanceof Error && /cancel|abort/i.test(`${err.name} ${err.message}`)) return 'cancelled';
    }
  }

  return (await copyText(inviteText(code, eventName))) ? 'copied' : 'failed';
}
