/**
 * A copy of a record for editing a draft without touching the store.
 *
 * The records here are plain JSON, so a round trip is enough; `structuredClone`
 * does not exist on Chromium 66 (EMUI 9) and would throw on those phones.
 */
export function cloneRecord<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
