import { isRecord } from '../../../utils/guards';

export interface DshNativeBinding {
  schemaVersion: 1;
  backend: 'native';
  home: string;
  preset?: string;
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
