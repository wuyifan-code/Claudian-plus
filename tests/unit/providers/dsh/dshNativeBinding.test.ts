import { normalizeDshHome, parseDshNativeBinding } from '@/providers/dsh/runtime/dshNativeBinding';

describe('dshNativeBinding', () => {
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

  it('normalizes POSIX, Windows drive, and UNC home paths consistently', () => {
    expect(normalizeDshHome('/home/User/.dsh///')).toBe('/home/User/.dsh');
    expect(normalizeDshHome('C:\\Users\\Alice\\.dsh\\')).toBe('c:/users/alice/.dsh');
    expect(normalizeDshHome('c:/Users/Alice/.dsh/')).toBe('c:/users/alice/.dsh');
    expect(normalizeDshHome('\\\\Server\\Share\\DSH\\')).toBe('//server/share/dsh');
    expect(normalizeDshHome('//Server/Share/DSH/')).toBe('//server/share/dsh');
  });
});
