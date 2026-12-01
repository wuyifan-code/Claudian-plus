import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { findCliBinaryPath, resolveConfiguredCliPath } from '@/utils/cliBinaryLocator';

describe('cliBinaryLocator', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-binary-locator-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('resolves configured CLI files', () => {
    const cliPath = path.join(tempDir, 'pi');
    fs.writeFileSync(cliPath, '');

    expect(resolveConfiguredCliPath(cliPath)).toBe(cliPath);
  });

  it('finds Windows npm .cmd shims on a PATH entry', () => {
    const binDir = path.join(tempDir, 'bin');
    const shimPath = path.join(binDir, 'pi.cmd');
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(shimPath, '');

    expect(findCliBinaryPath('pi', binDir, 'win32')).toBe(shimPath);
  });

  it('strips surrounding quotes and resolves Windows .ps1 or extensionless npm shims to spawnable siblings', () => {
    const binDir = path.join(tempDir, 'npm');
    const shShim = path.join(binDir, 'opencode');
    const ps1Shim = path.join(binDir, 'opencode.ps1');
    const cmdShim = path.join(binDir, 'opencode.cmd');
    fs.mkdirSync(binDir, { recursive: true });
    fs.writeFileSync(shShim, '#!/bin/sh\n');
    fs.writeFileSync(ps1Shim, '# pwsh\n');
    fs.writeFileSync(cmdShim, '@echo off\n');

    expect(resolveConfiguredCliPath(`"${cmdShim}"`, { platform: 'win32' })).toBe(cmdShim);
    expect(resolveConfiguredCliPath(`'${cmdShim}'`, { platform: 'win32' })).toBe(cmdShim);
    const expectedPs1 = process.platform === 'win32' ? cmdShim : ps1Shim;
    const expectedSh = process.platform === 'win32' ? cmdShim : shShim;
    expect(resolveConfiguredCliPath(`"${ps1Shim}"`, { platform: 'win32' })).toBe(expectedPs1);
    expect(resolveConfiguredCliPath(shShim, { platform: 'win32' })).toBe(expectedSh);
  });
});
