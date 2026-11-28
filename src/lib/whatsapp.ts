import { detectIntent, digitsOf, sameNumber } from '../../whatsapp-rules.js';

/**
 * The rules live in `whatsapp-rules.js` so the Worker can apply exactly the
 * same ones to messages arriving from the WhatsApp gateway.
 */
export { detectIntent };

export function normalisePhone(raw: string): string {
  return digitsOf(raw);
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
  if (digitsOf(from).length < 7) return undefined;
  for (const family of families) {
    for (const member of family.members) {
      if (sameNumber(member.phone, from)) {
        return { familyId: family.id, memberId: member.id, label: `${member.name} (${family.name})` };
      }
    }
    if (sameNumber(family.phone, from)) {
      return { familyId: family.id, label: family.name };
    }
  }
  return undefined;
}
