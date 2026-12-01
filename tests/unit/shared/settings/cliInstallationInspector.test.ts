import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  extractCliVersion,
  inspectCliInstallation,
  probeCliVersion,
} from '@/shared/settings/cliInstallationInspector';

describe('cliInstallationInspector', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-inspector-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('extracts semver versions from varied CLI outputs', () => {
    expect(extractCliVersion('claude 2.1.78 (Claude Code)')).toBe('2.1.78');
    expect(extractCliVersion('codex-cli v0.104.0-alpha.1')).toBe('0.104.0-alpha.1');
    expect(extractCliVersion('opencode 1.3.2+build.9')).toBe('1.3.2+build.9');
    expect(extractCliVersion('no version here')).toBeNull();
    expect(extractCliVersion(null)).toBeNull();
  });

  it('probes a real Node script entrypoint and extracts its version', async () => {
    const scriptPath = path.join(tempDir, 'fake-cli.js');
    fs.writeFileSync(scriptPath, 'console.log("fake-cli v3.4.5");\n', 'utf8');

    const version = await probeCliVersion(scriptPath);
    expect(version).toBe('3.4.5');

    const info = await inspectCliInstallation({
      resolvePath: () => scriptPath,
      configuredPath: `"${scriptPath}"`,
    });
    expect(info).toEqual({
      status: 'found',
      path: scriptPath,
      version: '3.4.5',
      source: 'custom',
    });
  });

  it('supports filesystem-only checks without spawning when probeVersion is false', async () => {
    const binPath = path.join(tempDir, 'agy.exe');
    fs.writeFileSync(binPath, 'not-a-real-binary', 'utf8');

    const info = await inspectCliInstallation({
      resolvePath: () => binPath,
      probeVersion: false,
    });
    expect(info).toEqual({
      status: 'found',
      path: binPath,
      version: null,
      source: 'auto',
    });
  });

  it('accepts directory roots with versionOverride when allowDirectoryPath is true', async () => {
    const info = await inspectCliInstallation({
      resolvePath: () => tempDir,
      configuredPath: tempDir,
      allowDirectoryPath: true,
      probeVersion: false,
      versionOverride: '0.2.2-rc.1',
      detail: 'Desktop',
    });
    expect(info).toEqual({
      status: 'found',
      path: tempDir,
      version: '0.2.2-rc.1',
      source: 'custom',
      detail: 'Desktop',
    });
  });

  it('returns missing safely when resolver returns null, throws, or points to a absent file', async () => {
    await expect(inspectCliInstallation({ resolvePath: () => null })).resolves.toMatchObject({
      status: 'missing',
      path: null,
      version: null,
    });

    await expect(inspectCliInstallation({
      resolvePath: () => {
        throw new Error('boom');
      },
    })).resolves.toMatchObject({
      status: 'missing',
      path: null,
      version: null,
    });

    await expect(inspectCliInstallation({
      resolvePath: () => path.join(tempDir, 'does-not-exist.exe'),
    })).resolves.toMatchObject({
      status: 'missing',
      path: null,
      version: null,
    });
  });
});
