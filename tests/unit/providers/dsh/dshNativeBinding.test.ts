import { parseDshNativeBinding } from '@/providers/dsh/runtime/dshNativeBinding';

describe('parseDshNativeBinding', () => {
  it('parses a valid v1 native binding with optional preset', () => {
    expect(parseDshNativeBinding({
      schemaVersion: 1,
      backend: 'native',
      home: '/home/user/.dsh',
      preset: 'claudian-plus',
    })).toEqual({
      schemaVersion: 1,
      backend: 'native',
      home: '/home/user/.dsh',
      preset: 'claudian-plus',
    });

    expect(parseDshNativeBinding({
      schemaVersion: 1,
      backend: 'native',
      home: '/home/user/.dsh',
    })).toEqual({
      schemaVersion: 1,
      backend: 'native',
      home: '/home/user/.dsh',
    });
  });

  it('rejects invalid or non-native bindings', () => {
    expect(parseDshNativeBinding(null)).toBeNull();
    expect(parseDshNativeBinding({ schemaVersion: 2, backend: 'native', home: '/a' })).toBeNull();
    expect(parseDshNativeBinding({ schemaVersion: 1, backend: 'acp', home: '/a' })).toBeNull();
    expect(parseDshNativeBinding({ schemaVersion: 1, backend: 'native', home: '   ' })).toBeNull();
    expect(parseDshNativeBinding({ schemaVersion: 1, backend: 'native', home: '/a', preset: 123 })).toBeNull();
  });
});
