import {
  asRecord,
  asRecordOrEmpty,
  isPlainObject,
  isRecord,
  readFiniteNumber,
  readNonEmptyString,
  readString,
} from '@/utils/guards';

describe('runtime guards', () => {
  it('isRecord matches non-null non-array objects only', () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord({ a: 1 })).toBe(true);
    expect(isRecord(Object.create(null))).toBe(true);
    expect(isRecord(new Date())).toBe(true);

    expect(isRecord(null)).toBe(false);
    expect(isRecord(undefined)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord('text')).toBe(false);
    expect(isRecord(42)).toBe(false);
    expect(isRecord(true)).toBe(false);
  });

  it('isPlainObject rejects non-plain prototypes like Date and Map', () => {
    expect(isPlainObject({})).toBe(true);
    expect(isPlainObject(Object.create(null))).toBe(true);

    expect(isPlainObject(new Date())).toBe(false);
    expect(isPlainObject(new Map())).toBe(false);
    expect(isPlainObject([])).toBe(false);
    expect(isPlainObject(null)).toBe(false);
  });

  it('asRecord and asRecordOrEmpty narrow records safely', () => {
    const obj = { ok: true };
    expect(asRecord(obj)).toBe(obj);
    expect(asRecord(null)).toBeNull();
    expect(asRecord([])).toBeNull();

    expect(asRecordOrEmpty(obj)).toBe(obj);
    expect(asRecordOrEmpty(null)).toEqual({});
    expect(asRecordOrEmpty('nope')).toEqual({});
  });

  it('readString and readNonEmptyString extract strings without coercion', () => {
    expect(readString('')).toBe('');
    expect(readString('  hi  ')).toBe('  hi  ');
    expect(readString(123)).toBeNull();
    expect(readString(null)).toBeNull();

    expect(readNonEmptyString('  hi  ')).toBe('hi');
    expect(readNonEmptyString('   ')).toBeNull();
    expect(readNonEmptyString('')).toBeNull();
    expect(readNonEmptyString(123)).toBeNull();
  });

  it('readFiniteNumber rejects NaN, Infinity, and non-numbers', () => {
    expect(readFiniteNumber(0)).toBe(0);
    expect(readFiniteNumber(-3.5)).toBe(-3.5);
    expect(readFiniteNumber(Number.NaN)).toBeNull();
    expect(readFiniteNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(readFiniteNumber('42')).toBeNull();
  });
});
