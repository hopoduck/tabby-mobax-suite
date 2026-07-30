// Row tinting for the sessions list.
//
// A profile's `color` and a group's `color` are free-form CSS color strings typed by the user in
// Tabby's own edit modals (a `<input type=color>` picker plus a free text field side by side), so
// the stored value can be absent, empty, or whitespace. The list renders the tint by binding the
// value into a `--mobax-row-tint` custom property and letting CSS `color-mix` set the opacity, so
// no color parsing happens here — the only decision is "tint or not".

/**
 * Normalize a stored profile/group color into either a usable CSS color string or null.
 * null means "no tint": the row keeps the default neutral hover/selection styling.
 */
export function normalizeRowColor(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') {
    return null;
  }
  const value = raw.trim();
  return value === '' ? null : value;
}
