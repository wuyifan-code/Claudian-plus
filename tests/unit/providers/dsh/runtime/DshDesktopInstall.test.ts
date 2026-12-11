import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  detectDshDesktopInstall,
  inspectDshDesktopInstall,
  parseRegistryInstallLocations,
} from '@/providers/dsh/runtime/DshDesktopInstall';

async function writeFileAt(path: string, contents = ''): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, contents);
}

async function createDesktopInstall(root: string, version = '0.2.2-rc.1'): Promise<void> {
  await writeFileAt(join(root, 'DeepSeek Harness.exe'));
  await writeFileAt(join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'));
  await writeFileAt(join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-cmdline', 'lib', 'index.js'));
  await writeFileAt(join(root, 'resources', 'runtime', 'primary-runtime', 'runtime.json'), JSON.stringify({ desktopVersion: version }));
  await writeFileAt(
    join(root, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'),
    '@echo off\nset "ELECTRON_RUN_AS_NODE=1"\n"%~dp0..\\..\\..\\..\\DeepSeek Harness.exe" --expose-internals "%~dp0..\\..\\..\\app.asar\\dsh\\node_modules\\@deepseek-ai\\dsh-desktop-host\\lib\\cli.js" %*\n',
  );
}

describe('DeepSeek Harness Desktop installation discovery', () => {
  let directory: string;
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'dsh-desktop-test-')); });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

  it('recognizes an installation root, its executable, its launcher shim, and its packaged runtime', async () => {
    const root = join(directory, 'DeepSeek Harness');
    await createDesktopInstall(root);
    const executable = join(root, 'DeepSeek Harness.exe');
    const expected = {
      root,
      executable,
      runtimeDir: join(root, 'resources', 'app.asar', 'dsh'),
      entry: join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'),
      version: '0.2.2-rc.1',
    };
    expect(await inspectDshDesktopInstall(root)).toEqual(expected);
    expect(await inspectDshDesktopInstall(executable)).toEqual(expected);
    expect(await inspectDshDesktopInstall(join(root, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'))).toEqual(expected);
    expect(await inspectDshDesktopInstall(join(root, 'resources', 'runtime', 'cli', 'bin', 'dsh.cmd'), 'linux')).toEqual(expected);
    expect(await inspectDshDesktopInstall(expected.runtimeDir)).toEqual(expected);
  });

  it('rejects npm CLI shims and unrelated executables', async () => {
    const npm = join(directory, 'npm', 'dsh.cmd');
    await writeFileAt(npm, '@echo off\nnode "%~dp0\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*\n');
    expect(await inspectDshDesktopInstall(npm)).toBeNull();
    await writeFileAt(join(directory, 'Other.exe'), '');
    expect(await inspectDshDesktopInstall(join(directory, 'Other.exe'))).toBeNull();
    expect(await inspectDshDesktopInstall(join(directory, 'missing'))).toBeNull();
  });

  it('detects a conventional per-user installation without touching the registry', async () => {
    const root = join(directory, 'Programs', 'DeepSeek Harness');
    await createDesktopInstall(root, '9.9.9');
    const env = { LOCALAPPDATA: directory } as NodeJS.ProcessEnv;
    const install = await detectDshDesktopInstall(env, 'win32', { registry: false });
    expect(install?.root).toBe(root);
    expect(install?.version).toBe('9.9.9');
    expect(await detectDshDesktopInstall({ LOCALAPPDATA: join(directory, 'empty') }, 'win32', { registry: false })).toBeNull();
  });

  it('reads install locations from uninstall records and ignores other products', () => {
    const output = [
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\1bf39983',
      '    DisplayName    REG_SZ    DeepSeek Harness',
      '    InstallLocation    REG_SZ    D:\\Qoder\\DSH',
      '',
      'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\other',
      '    DisplayName    REG_SZ    Other App',
      '    InstallLocation    REG_SZ    C:\\Other',
    ].join('\r\n');
    expect(parseRegistryInstallLocations(output)).toEqual(['D:\\Qoder\\DSH']);
  });

  it('returns null cleanly for an npm dsh.cmd shim without Desktop resources', async () => {
    const npmDir = join(directory, 'npm');
    await mkdir(npmDir, { recursive: true });
    const cmdShim = join(npmDir, 'dsh.cmd');
    await writeFile(cmdShim, '@ECHO off\r\nnode "%~dp0\\node_modules\\@deepseek-ai\\dsh\\lib\\bin.js" %*\r\n');
    expect(await inspectDshDesktopInstall(cmdShim, 'win32')).toBeNull();
  });
});
