import { isRecord } from '../../../utils/guards';

export interface DshNativeBinding {
  schemaVersion: 1;
  backend: 'native';
  home: string;
  preset?: string;
}

/** Normalizes a DeepSeek native home path for case/separator-insensitive equality checks. */
export function normalizeDshHome(home: string): string {
  const normalized = home.replace(/\\/g, '/');
  const trimmed = normalized.replace(/\/+$/, '');
  return /^[a-z]:\/|^\/\//i.test(normalized) ? trimmed.toLowerCase() : trimmed;
}

/** Validates and extracts a schema-v1 native DeepSeek session binding from opaque state. */
export function parseDshNativeBinding(value: unknown): DshNativeBinding | null {
  if (
    !isRecord(value)
    || value.schemaVersion !== 1
    || value.backend !== 'native'
    || typeof value.home !== 'string'
    || !value.home.trim()
    || (value.preset !== undefined && typeof value.preset !== 'string')
  ) {
    return null;
  }

  return {
    schemaVersion: 1,
    backend: 'native',
    home: value.home,
    ...(typeof value.preset === 'string' ? { preset: value.preset } : {}),
  };
}
