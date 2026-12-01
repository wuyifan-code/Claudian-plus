import type * as childProcess from 'child_process';
import { promisify } from 'util';

const mockExecFile = jest.fn();

jest.mock('child_process', () => {
  const actual = jest.requireActual<typeof childProcess>('child_process');
  const execFileMock = Object.assign(
    (...args: any[]) => mockExecFile(...args),
    {
      [promisify.custom]: (...args: any[]) => new Promise((resolve, reject) => {
        mockExecFile(...args, (error: unknown, stdout: unknown, stderr: unknown) => {
          if (error) {
            reject(error);
          } else {
            resolve({ stdout, stderr });
          }
        });
      }),
    },
  );
  return {
    ...actual,
    execFile: execFileMock,
  };
});

import {
  parseDefaultWslDistroListOutput,
  resetDefaultWslDistroCache,
  resolveCodexExecutionTarget,
  resolveCodexExecutionTargetAsync,
} from '@/providers/codex/runtime/CodexExecutionTargetResolver';

describe('resolveCodexExecutionTarget', () => {
  it('infers the WSL distro from a \\\\wsl$ workspace path', () => {
    const target = resolveCodexExecutionTarget({
      settings: {
        providerConfigs: {
          codex: {
            installationMethod: 'wsl',
          },
        },
      },
      hostPlatform: 'win32',
      hostVaultPath: '\\\\wsl$\\Ubuntu\\home\\user\\repo',
    });

    expect(target).toMatchObject({
      method: 'wsl',
      platformFamily: 'unix',
      platformOs: 'linux',
      distroName: 'Ubuntu',
    });
  });

  it('uses the explicit WSL distro override when the workspace path is a Windows drive path', () => {
    const target = resolveCodexExecutionTarget({
      settings: {
        providerConfigs: {
          codex: {
            installationMethod: 'wsl',
            wslDistroOverride: 'Debian',
          },
        },
      },
      hostPlatform: 'win32',
      hostVaultPath: 'C:\\repo',
    });

    expect(target).toMatchObject({
      method: 'wsl',
      distroName: 'Debian',
    });
  });

  it('falls back to the default WSL distro when the workspace path is a Windows drive path', () => {
    const target = resolveCodexExecutionTarget({
      settings: {
        providerConfigs: {
          codex: {
            installationMethod: 'wsl',
          },
        },
      },
      hostPlatform: 'win32',
      hostVaultPath: 'C:\\repo',
      resolveDefaultWslDistro: () => 'Ubuntu',
    });

    expect(target).toMatchObject({
      method: 'wsl',
      distroName: 'Ubuntu',
    });
  });

  it('preserves native host execution on non-Windows hosts', () => {
    const target = resolveCodexExecutionTarget({
      settings: {
        providerConfigs: {
          codex: {
            installationMethod: 'wsl',
          },
        },
      },
      hostPlatform: 'darwin',
      hostVaultPath: '/Users/example/repo',
    });

    expect(target).toMatchObject({
      method: 'host-native',
      platformFamily: 'unix',
      platformOs: 'macos',
    });
  });
});

describe('parseDefaultWslDistroListOutput', () => {
  const distroListOutput = `
  NAME              STATE           VERSION
* Ubuntu-24.04      Running         2
  Debian            Stopped         2
`;

  it('extracts the starred default distro from wsl --list --verbose output', () => {
    expect(parseDefaultWslDistroListOutput(distroListOutput)).toBe('Ubuntu-24.04');
  });

  it('decodes the native UTF-16LE output emitted by wsl.exe list commands', () => {
    expect(parseDefaultWslDistroListOutput(
      Buffer.from(distroListOutput, 'utf16le'),
    )).toBe('Ubuntu-24.04');
  });

  it('continues to accept UTF-8 output when WSL_UTF8 is enabled', () => {
    expect(parseDefaultWslDistroListOutput(
      Buffer.from(distroListOutput, 'utf8'),
    )).toBe('Ubuntu-24.04');
  });

  it('returns undefined when no default distro marker is present', () => {
    expect(parseDefaultWslDistroListOutput(`
NAME              STATE           VERSION
Ubuntu-24.04      Running         2
Debian            Stopped         2
`)).toBeUndefined();
  });
});

describe('resolveCodexExecutionTargetAsync memoization', () => {
  afterEach(() => {
    resetDefaultWslDistroCache();
    mockExecFile.mockReset();
  });

  it('memoizes and deduplicates default WSL distro lookups without blocking sync resolution', async () => {
    mockExecFile.mockImplementation((...args: any[]) => {
      const callback = args[args.length - 1];
      callback(null, Buffer.from('\n  NAME            STATE           VERSION\n* Ubuntu          Running         2\n', 'utf8'), Buffer.alloc(0));
      return {} as any;
    });

    const options = {
      settings: { providerConfigs: { codex: { installationMethod: 'wsl' } } },
      hostPlatform: 'win32' as const,
      hostVaultPath: 'C:\\repo',
    };

    expect(resolveCodexExecutionTarget(options).distroName).toBeUndefined();

    const [first, second] = await Promise.all([
      resolveCodexExecutionTargetAsync(options),
      resolveCodexExecutionTargetAsync(options),
    ]);
    const third = await resolveCodexExecutionTargetAsync(options);

    expect(first.distroName).toBe('Ubuntu');
    expect(second.distroName).toBe('Ubuntu');
    expect(third.distroName).toBe('Ubuntu');
    expect(mockExecFile).toHaveBeenCalledTimes(1);
    expect(resolveCodexExecutionTarget(options).distroName).toBe('Ubuntu');
  });
});
