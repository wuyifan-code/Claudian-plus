import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { resolveConfiguredClaudeCliPath } from '@/providers/claude/cli/findClaudeCLIPath';

describe('resolveConfiguredClaudeCliPath', () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-cli-resolve-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('strips surrounding quotes and resolves Windows npm shims to the Node entrypoint', () => {
    const pkgDir = path.join(tempDir, 'node_modules', '@anthropic-ai', 'claude-code');
    const wrapper = path.join(pkgDir, 'cli-wrapper.cjs');
    const cmdShim = path.join(tempDir, 'claude.cmd');
    const ps1Shim = path.join(tempDir, 'claude.ps1');
    const shShim = path.join(tempDir, 'claude');

    fs.mkdirSync(pkgDir, { recursive: true });
    fs.writeFileSync(wrapper, '// wrapper\n');
    fs.writeFileSync(cmdShim, '@echo off\n');
    fs.writeFileSync(ps1Shim, '# pwsh\n');
    fs.writeFileSync(shShim, '#!/bin/sh\n');

    expect(resolveConfiguredClaudeCliPath(`"${wrapper}"`)).toBe(wrapper);

    const expectedWindowsEntry = process.platform === 'win32' ? wrapper : cmdShim;
    const expectedPs1Entry = process.platform === 'win32' ? wrapper : ps1Shim;
    const expectedShEntry = process.platform === 'win32' ? wrapper : shShim;
    expect(resolveConfiguredClaudeCliPath(`"${cmdShim}"`, { platform: 'win32' })).toBe(expectedWindowsEntry);
    expect(resolveConfiguredClaudeCliPath(`'${ps1Shim}'`, { platform: 'win32' })).toBe(expectedPs1Entry);
    expect(resolveConfiguredClaudeCliPath(shShim, { platform: 'win32' })).toBe(expectedShEntry);
    expect(resolveConfiguredClaudeCliPath(tempDir, { allowDirectory: true, platform: 'win32' })).toBe(wrapper);
    // Without allowDirectory, runtime lookup skips directories so legacy fallback applies.
    expect(resolveConfiguredClaudeCliPath(tempDir, { platform: 'win32' })).toBeNull();
  });
});
