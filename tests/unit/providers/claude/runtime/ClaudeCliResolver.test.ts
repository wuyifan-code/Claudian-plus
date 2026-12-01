import * as fs from 'fs';

import { ClaudeCliResolver } from '@/providers/claude/runtime/ClaudeCliResolver';

jest.mock('fs', () => {
  const actual = jest.requireActual('fs');
  return {
    ...actual,
    existsSync: jest.fn(),
    statSync: jest.fn(),
  };
});

jest.mock('@/utils/env', () => {
  const actual = jest.requireActual('@/utils/env');
  return {
    ...actual,
    getHostnameKey: () => 'host-a',
  };
});

describe('ClaudeCliResolver', () => {
  const mockedExists = fs.existsSync as jest.Mock;
  const mockedStat = fs.statSync as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    mockedExists.mockReturnValue(false);
    mockedStat.mockReturnValue({ isFile: () => false });
  });

  it('memoizes legacy path, host path, and env text in matching slots and invalidates on changes', () => {
    mockedExists.mockImplementation((target: fs.PathLike) => {
      const normalized = String(target);
      return normalized === '/host/claude' || normalized === '/legacy/claude';
    });
    mockedStat.mockImplementation((target: fs.PathLike) => ({
      isFile: () => String(target) === '/host/claude' || String(target) === '/legacy/claude',
    }));

    const resolver = new ClaudeCliResolver();
    const firstSettings = {
      sharedEnvironmentVariables: 'FOO=1',
      providerConfigs: {
        claude: {
          cliPath: '/legacy/claude',
          cliPathsByHost: { 'host-a': '/host/claude' },
        },
      },
    };

    expect(resolver.resolveFromSettings(firstSettings)).toBe('/host/claude');
    expect((resolver as unknown as { lastCliPath: string }).lastCliPath).toBe('/legacy/claude');
    expect((resolver as unknown as { lastHostnamePath: string }).lastHostnamePath).toBe('/host/claude');

    // Second call hits memo cache without extra filesystem stats.
    expect(resolver.resolveFromSettings(firstSettings)).toBe('/host/claude');
    expect(mockedStat).toHaveBeenCalledTimes(1);

    // Clearing the host override falls back cleanly to legacy path.
    const fallbackSettings = {
      sharedEnvironmentVariables: 'FOO=1',
      providerConfigs: {
        claude: {
          cliPath: '/legacy/claude',
          cliPathsByHost: {},
        },
      },
    };
    expect(resolver.resolveFromSettings(fallbackSettings)).toBe('/legacy/claude');
    expect(mockedStat).toHaveBeenCalledTimes(2);
  });
});
