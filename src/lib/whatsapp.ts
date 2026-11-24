import type { Intent } from './types';

const DECLINED =
  /\b(not coming|not attending|can'?t come|cannot come|can'?t make|cannot make|won'?t make|won'?t be there|won'?t be able|no longer coming|unable to attend|cancel(?:ling|led)?|not available|staying home)\b/i;
const ARRIVED =
  /\b(arrived|i'?m here|im here|we'?re here|we are here|am here|just reached|reached|just got (?:here|in)|at the (?:venue|square|crusade|church|ground)|present|i don land|we don land|we don reach)\b/i;
const READY =
  /\b(ready|waiting|finished|we'?re done|we are done|i'?m done|heading (?:home|back)|want to go home|going home|pick (?:me|us) up|pickup|pick up|come (?:and )?(?:get|pick)|outside now|at the gate)\b/i;
const GOING =
  /\b(coming|i'?ll be there|will attend|am attending|on my way|i dey come|yes,? (?:i'?ll|i will)|we will be there)\b/i;

export function detectIntent(text: string): Intent {
  const value = text.trim();
  if (!value) return 'unknown';
  if (DECLINED.test(value)) return 'declined';
  if (ARRIVED.test(value)) return 'arrived';
  if (READY.test(value)) return 'ready';
  if (GOING.test(value)) return 'going';
  return 'unknown';
}

export function normalisePhone(raw: string): string {
  return raw.replace(/[^\d]/g, '').replace(/^0+/, '');
}

/** Matches a WhatsApp sender number against saved family and member numbers. */
export interface PhoneMatch {
  familyId: string;
  memberId?: string;
  label: string;
}

export function matchPhone(
  families: { id: string; name: string; phone: string; members: { id: string; name: string; phone?: string }[] }[],
  from: string,
): PhoneMatch | undefined {
  const target = normalisePhone(from);
  if (target.length < 7) return undefined;
  const same = (value?: string) => {
    const clean = normalisePhone(value ?? '');
    if (clean.length < 7) return false;
    return clean.endsWith(target) || target.endsWith(clean);
  };
  for (const family of families) {
    for (const member of family.members) {
      if (same(member.phone)) {
        return { familyId: family.id, memberId: member.id, label: `${member.name} (${family.name})` };
      }
    }
    if (same(family.phone)) {
      return { familyId: family.id, label: family.name };
    }
  }
  return undefined;
}
