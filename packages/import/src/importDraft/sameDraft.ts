/**
 * The same content, key order aside: an op that writes a Block anew with what
 * it had is no change. Parts both share are not walked.
 */
export function sameDraft(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = (value: Record<string, unknown>) => Object.keys(value).filter((k) => value[k] !== undefined);
  const own = keys(x);
  return own.length === keys(y).length && own.every((k) => sameDraft(x[k], y[k]));
}
