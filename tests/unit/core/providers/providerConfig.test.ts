import {
  getProviderConfig,
  normalizeHostnameCliPaths,
  setProviderConfig,
} from '@/core/providers/providerConfig';

describe('providerConfig', () => {
  it('normalizes hostname-keyed CLI path maps by trimming non-empty strings and dropping invalid entries', () => {
    expect(normalizeHostnameCliPaths(null)).toEqual({});
    expect(normalizeHostnameCliPaths(['/usr/bin/foo'])).toEqual({});
    expect(normalizeHostnameCliPaths({
      hostA: '  /usr/local/bin/codex  ',
      hostB: '   ',
      hostC: 42,
      hostD: '/opt/bin/claude',
    })).toEqual({
      hostA: '/usr/local/bin/codex',
      hostD: '/opt/bin/claude',
    });
  });

  it('reads and writes shallow copies of per-provider config bags', () => {
    const settings: Record<string, unknown> = {};
    expect(getProviderConfig(settings, 'codex')).toEqual({});

    const config = { enabled: true };
    setProviderConfig(settings, 'codex', config);
    config.enabled = false;
    expect(getProviderConfig(settings, 'codex')).toEqual({ enabled: true });
  });
});
