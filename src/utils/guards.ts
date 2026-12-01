/**
 * Canonical runtime type guards and primitive readers for untrusted JSON,
 * settings bags, and provider wire payloads.
 */

/** Returns true for any non-null, non-array object (JSON object / record). */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Returns true only for plain objects created by object literals or
 * `Object.create(null)` (rejects class instances such as `Date` or `Map`).
 */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value)) {
    return false;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Returns `value` narrowed to a record, or `null` otherwise. */
export function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

/** Returns `value` narrowed to a record, or a fresh empty object otherwise. */
export function asRecordOrEmpty(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

/** Returns `value` when it is a string (including empty), or `null` otherwise. */
export function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Returns the trimmed string when `value` is a non-blank string, or `null`. */
export function readNonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Returns `value` when it is a finite number, or `null` otherwise. */
export function readFiniteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
