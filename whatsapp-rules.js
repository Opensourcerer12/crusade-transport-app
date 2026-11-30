/**
 * The rules the app and the Worker both apply to a WhatsApp message.
 *
 * `src/lib/whatsapp.ts` uses them for a message pasted in by hand; `worker.js`
 * uses them for one delivered by the gateway. They live here, in plain
 * JavaScript, because the Worker is deployed as-is and cannot import TypeScript.
 */

const DECLINED =
  /\b(not coming|not attending|can'?t come|cannot come|can'?t make|cannot make|won'?t make|won'?t be there|won'?t be able|no longer coming|unable to attend|cancel(?:ling|led)?|not available|staying home)\b/i;
const ARRIVED =
  /\b(arrived|i'?m here|im here|we'?re here|we are here|am here|just reached|reached|just got (?:here|in)|at the (?:venue|square|crusade|church|ground)|present|i don land|we don land|we don reach)\b/i;
const READY =
  /\b(ready|waiting|finished|we'?re done|we are done|i'?m done|heading (?:home|back)|want to go home|going home|pick (?:me|us) up|pickup|pick up|come (?:and )?(?:get|pick)|outside now|at the gate)\b/i;
const GOING =
  /\b(coming|i'?ll be there|will attend|am attending|on my way|i dey come|yes,? (?:i'?ll|i will)|we will be there)\b/i;

/**
 * What a message means, or `unknown` when it says nothing about coming.
 * Declines are checked first, because "cannot come" also contains "come".
 *
 * @param {string} text
 * @returns {'declined'|'arrived'|'ready'|'going'|'unknown'}
 */
export function detectIntent(text) {
  const value = String(text ?? '').trim();
  if (!value) return 'unknown';
  if (DECLINED.test(value)) return 'declined';
  if (ARRIVED.test(value)) return 'arrived';
  if (READY.test(value)) return 'ready';
  if (GOING.test(value)) return 'going';
  return 'unknown';
}

/**
 * Digits only, without leading zeros. One phone saves `0803…` and WhatsApp
 * delivers `234803…`, so numbers are compared on their tails instead.
 *
 * @param {string|undefined} value
 * @returns {string}
 */
export function digitsOf(value) {
  return String(value ?? '')
    .replace(/[^\d]/g, '')
    .replace(/^0+/, '');
}

/**
 * Whether two numbers are the same phone. Anything shorter than seven digits is
 * too short to identify a person, so it matches nothing.
 *
 * @param {string|undefined} a
 * @param {string|undefined} b
 * @returns {boolean}
 */
export function sameNumber(a, b) {
  const left = digitsOf(a);
  const right = digitsOf(b);
  if (left.length < 7 || right.length < 7) return false;
  return left.endsWith(right) || right.endsWith(left);
}

/**
 * A word that means something to the line itself rather than to the roster.
 *
 * @param {string} text
 * @returns {'help'|'stop'|null}
 */
export function botCommand(text) {
  const value = String(text ?? '')
    .trim()
    .toLowerCase()
    .replace(/[.!?\s]+$/g, '');
  if (/^(help|menu|info|command|commands|\?)$/.test(value)) return 'help';
  if (/^(stop|unsubscribe|remove me)$/.test(value)) return 'stop';
  return null;
}

/**
 * What the line says back, or `''` when it should stay quiet.
 *
 * The reply is written to be read on a phone at a noisy venue: one sentence of
 * thanks, one of what happens next, and never more than a WhatsApp preview shows.
 * `name` is the person who wrote in, and `eventName` is only used for the menu.
 *
 * @param {{ intent?: string, name?: string, eventName?: string, command?: string|null }} input
 * @returns {string}
 */
export function botReply({ intent, name, eventName, command } = {}) {
  const who = String(name ?? '').trim();
  const event = String(eventName ?? '').trim();

  if (command === 'stop')
    return 'There is nothing to unsubscribe from: this number only answers transport questions. Ask the coordinator to take you off the list.';

  if (command === 'help' || intent === 'unknown') {
    const lead = event ? `${event}: ` : 'Transport line: ';
    return `${lead}reply ARRIVED when you reach the venue, READY when you want a car home, or NOT COMING. Your name updates itself; anything else is read by a person.`;
  }

  const thanks = who ? `Thank you, ${who}.` : 'Thank you.';
  if (intent === 'arrived')
    return `${thanks} You are marked as at the venue. Reply READY when you want a car home.`;
  if (intent === 'ready')
    return `${thanks} You are on the list for a car home, and someone will send you the car and the time.`;
  if (intent === 'going') return `${thanks} You are down as coming. Reply ARRIVED when you get here.`;
  if (intent === 'declined') return `${thanks} You are marked as not coming.`;
  return '';
}
