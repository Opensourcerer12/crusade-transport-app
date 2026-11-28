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
