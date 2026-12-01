import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import {
  createDebouncedAsyncRunner,
  detectCliPath,
  resolveCliPathInput,
  validateCliFilePath,
} from '@/shared/settings/cliPathResolver';

describe('resolveCliPathInput', () => {
  it('treats an empty field as "use PATH"', async () => {
    await expect(resolveCliPathInput('   ', 'opencode')).resolves.toEqual({ path: null, error: null });
  });

  it('accepts a bare command name found on the enhanced PATH', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-path-'));
    const shim = path.join(dir, process.platform === 'win32' ? 'opencode.cmd' : 'opencode');
    fs.writeFileSync(shim, '');
    try {
      await expect(resolveCliPathInput('opencode', 'opencode', dir)).resolves.toEqual({ path: shim, error: null });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('reports a bare name that is not on PATH', async () => {
    await expect(resolveCliPathInput('definitely-not-a-cli', 'definitely-not-a-cli', '')).resolves.toEqual({
      path: null,
      error: 'not-found',
    });
  });

  it('accepts an absolute file path', async () => {
    const file = path.join(os.tmpdir(), `cli-${Date.now()}.sh`);
    fs.writeFileSync(file, '');
    try {
      await expect(resolveCliPathInput(file, 'x')).resolves.toEqual({ path: file, error: null });
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  it('rejects a directory and a missing path', async () => {
    await expect(resolveCliPathInput(os.tmpdir(), 'x')).resolves.toMatchObject({ error: 'not-a-file' });
    await expect(resolveCliPathInput(path.join(os.tmpdir(), 'nope-not-here'), 'x')).resolves.toMatchObject({
      error: 'not-found',
    });
  });

  it('strips surrounding quotes and resolves directories containing the target binary', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-quoted-'));
    const bin = path.join(dir, process.platform === 'win32' ? 'kimi.exe' : 'kimi');
    fs.writeFileSync(bin, '');
    try {
      await expect(resolveCliPathInput(`"${bin}"`, 'kimi')).resolves.toEqual({ path: bin, error: null });
      await expect(resolveCliPathInput(`'${bin}'`, 'kimi')).resolves.toEqual({ path: bin, error: null });
      await expect(resolveCliPathInput(`"${dir}"`, 'kimi')).resolves.toEqual({ path: bin, error: null });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('validateCliFilePath', () => {
  it('validates existing files, directories, and missing files asynchronously', async () => {
    const file = path.join(os.tmpdir(), `cli-file-${Date.now()}.sh`);
    fs.writeFileSync(file, '');
    try {
      await expect(validateCliFilePath('   ')).resolves.toEqual({ path: null, error: null });
      await expect(validateCliFilePath(file)).resolves.toEqual({ path: file, error: null });
      await expect(validateCliFilePath(os.tmpdir())).resolves.toEqual({ path: null, error: 'not-a-file' });
      await expect(validateCliFilePath(path.join(os.tmpdir(), 'missing-cli-bin'))).resolves.toEqual({
        path: null,
        error: 'not-found',
      });
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});

describe('detectCliPath', () => {
  it('finds a shim on the given PATH', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cli-detect-'));
    const shim = path.join(dir, process.platform === 'win32' ? 'agy.exe' : 'agy');
    fs.writeFileSync(shim, '');
    try {
      await expect(detectCliPath('agy', dir)).resolves.toBe(shim);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null when the binary is absent', async () => {
    await expect(detectCliPath('nothing-here', '')).resolves.toBeNull();
  });
});

describe('createDebouncedAsyncRunner', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('debounces rapid calls and flushes immediately when requested', async () => {
    jest.useFakeTimers();
    const seen: Array<{ value: string; gen: number }> = [];
    const runner = createDebouncedAsyncRunner<string>(async (value, gen) => {
      seen.push({ value, gen });
    }, 250);

    runner.schedule('a');
    runner.schedule('ab');
    runner.schedule('abc');
    expect(seen).toEqual([]);

    await jest.advanceTimersByTimeAsync(250);
    expect(seen).toHaveLength(1);
    expect(seen[0].value).toBe('abc');

    runner.schedule('pending');
    await runner.flush('flushed');
    await jest.advanceTimersByTimeAsync(300);
    expect(seen).toHaveLength(2);
    expect(seen[1].value).toBe('flushed');
  });
});
