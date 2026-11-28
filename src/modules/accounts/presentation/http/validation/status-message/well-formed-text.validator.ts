/**
 * Whether a string is well-formed UTF-16: every high surrogate (U+D800 to U+DBFF) is followed by a
 * low one (U+DC00 to U+DFFF) and no low surrogate stands alone, as `String.prototype.isWellFormed`
 * of ES2024 says. JSON can carry an unpaired surrogate as an escape (`"\ud800"`) that the
 * generated validators accept, but PostgreSQL cannot store it in `jsonb` or `text`, so the
 * boundary refuses it before any transaction.
 */
export function isWellFormedText(value: string): boolean {
  for (let index: number = 0; index < value.length; index += 1) {
    const code: number = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next: number = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}
