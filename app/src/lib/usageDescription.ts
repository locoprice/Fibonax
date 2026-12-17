/**
 * Usage description: one short note on a snippet or a prompt that says when and
 * how to use it ("Use as a first reply when a new lead arrives, to buy time").
 *
 * It is optional. An item with no note holds null: "no note" is one value, never
 * an empty string, so a reader needs one check. The editors show a switch that
 * is off until a note exists; turning it off saves null.
 *
 * The extension and the phone page carry a copy of the limit and of how a note
 * is cleaned (`cleanUsageDescription`). `scripts/check-usage-description.js`
 * holds every copy to this file.
 */

/** The longest note: a sentence or two. The database checks the same number. */
export const USAGE_DESCRIPTION_MAX = 200;

/**
 * A note as it is stored: line breaks and runs of spaces become single spaces,
 * the ends are trimmed, the length is capped, and nothing left is null.
 */
export function cleanUsageDescription(value: string | null | undefined): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim().slice(0, USAGE_DESCRIPTION_MAX).trim();
  return text === '' ? null : text;
}
