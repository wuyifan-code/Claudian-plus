import * as fs from 'fs';
import * as path from 'path';

import { getCliBinaryCandidates, isWindowsDriveOrUncPath } from '../../utils/cliBinaryLocator';
import { getEnhancedPath } from '../../utils/env';
import { normalizeCliPathInput, parsePathEntries } from '../../utils/path';

export type CliPathError = 'not-found' | 'not-a-file' | 'not-absolute';

export interface CliPathResolution {
  /** Absolute executable path, or null when the field is empty. */
  path: string | null;
  error: CliPathError | null;
}

export interface ResolveCliPathInputOptions {
  /** Optional provider-specific normalizer (e.g., Claude npm entrypoint or DSH Desktop root). */
  resolveCustomPath?: (normalizedInput: string) => Promise<string | null> | string | null;
  /** Optional provider-specific auto-detector for bare command names. */
  detectBinary?: (envPath?: string) => Promise<string | null> | string | null;
  platform?: NodeJS.Platform;
}

export interface DebouncedAsyncRunner<T> {
  schedule: (value: T) => void;
  flush: (value: T) => Promise<void>;
  nextGeneration: () => number;
  isLatest: (generation: number) => boolean;
  cancel: () => void;
}

function looksLikePath(value: string): boolean {
  return /[\\/]/.test(value) || /^[a-zA-Z]:/.test(value) || value.startsWith('~');
}

async function isExistingFileAsync(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(filePath);
    return stat.isFile();
  } catch {
    return false;
  }
}

async function resolveWindowsSiblingAsync(filePath: string): Promise<string | null> {
  if (!isWindowsDriveOrUncPath(filePath)) {
    return null;
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext !== '' && ext !== '.ps1') {
    return null;
  }

  const base = ext === '.ps1' ? filePath.slice(0, -ext.length) : filePath;
  for (const candidateExt of ['.exe', '.cmd', '.bat']) {
    const candidate = `${base}${candidateExt}`;
    if (await isExistingFileAsync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function findCliBinaryPathAsync(
  binaryName: string,
  envPath?: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  const binaryNames = getCliBinaryCandidates(binaryName, platform);
  const searchEntries = parsePathEntries(getEnhancedPath(envPath));

  for (const dir of searchEntries) {
    if (!dir) continue;
    for (const candidateName of binaryNames) {
      const candidate = path.join(dir, candidateName);
      if (await isExistingFileAsync(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * Validates that a non-empty CLI path string expands (stripping surrounding
 * quotes and expanding env vars / ~) to an existing file.
 */
export async function validateCliFilePath(
  raw: string,
  platform: NodeJS.Platform = process.platform,
): Promise<CliPathResolution> {
  let expanded: string;
  try {
    expanded = normalizeCliPathInput(raw, platform);
  } catch {
    return { path: null, error: 'not-found' };
  }
  if (!expanded) {
    return { path: null, error: null };
  }

  try {
    const stat = await fs.promises.stat(expanded);
    if (!stat.isFile()) {
      return { path: null, error: 'not-a-file' };
    }
    if (platform === 'win32') {
      const sibling = await resolveWindowsSiblingAsync(expanded);
      if (sibling) {
        return { path: sibling, error: null };
      }
    }
    return { path: expanded, error: null };
  } catch {
    if (platform === 'win32') {
      const sibling = await resolveWindowsSiblingAsync(expanded);
      if (sibling) {
        return { path: sibling, error: null };
      }
    }
    return { path: null, error: 'not-found' };
  }
}

/**
 * Resolves what the user typed into a provider's CLI path field asynchronously.
 *
 * Accepts:
 * - empty string (use auto-detection / PATH)
 * - quoted Windows Explorer paths ("C:\...\cli.exe")
 * - env-variable / tilde / MSYS paths (%APPDATA%\npm\codex.cmd, ~/.local/bin/kimi)
 * - bare command names (`opencode`, `claude`, `codex`) resolved on enhanced PATH
 * - Windows `.ps1` or extensionless npm shims (resolved to sibling `.exe`/`.cmd`/`.bat`)
 * - directories containing the expected binary (resolved to the binary inside)
 */
export async function resolveCliPathInput(
  raw: string,
  binaryName: string,
  envPath?: string,
  options: ResolveCliPathInputOptions = {},
): Promise<CliPathResolution> {
  const platform = options.platform ?? process.platform;
  let normalized: string;
  try {
    normalized = normalizeCliPathInput(raw, platform);
  } catch {
    return { path: null, error: 'not-found' };
  }
  if (!normalized) {
    return { path: null, error: null };
  }

  if (!looksLikePath(normalized)) {
    const found = options.detectBinary && normalized.toLowerCase() === binaryName.toLowerCase()
      ? await options.detectBinary(envPath)
      : await findCliBinaryPathAsync(normalized || binaryName, envPath, platform);
    return found ? { path: found, error: null } : { path: null, error: 'not-found' };
  }

  if (options.resolveCustomPath) {
    const customResolved = await options.resolveCustomPath(normalized);
    if (customResolved) {
      return { path: customResolved, error: null };
    }
  }

  try {
    const stat = await fs.promises.stat(normalized);
    if (typeof stat.isDirectory === 'function' ? stat.isDirectory() : !stat.isFile()) {
      for (const candidateName of getCliBinaryCandidates(binaryName, platform)) {
        const candidate = path.join(normalized, candidateName);
        if (await isExistingFileAsync(candidate)) {
          return { path: candidate, error: null };
        }
      }
      return { path: null, error: 'not-a-file' };
    }
  } catch {
    // Fall through to file/sibling validation below.
  }

  return validateCliFilePath(normalized, platform);
}

/** The command name a provider should fall back to when nothing is configured. */
export async function detectCliPath(binaryName: string, envPath?: string): Promise<string | null> {
  return findCliBinaryPathAsync(binaryName, envPath);
}

/**
 * Debounces async CLI path checks while tracking generations so stale checks
 * never overwrite newer validation state and blur flushes immediately.
 */
export function createDebouncedAsyncRunner<T>(
  task: (value: T, generation: number) => Promise<void>,
  delayMs = 250,
): DebouncedAsyncRunner<T> {
  let timer: number | null = null;
  let generation = 0;

  const cancel = (): void => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const run = async (value: T): Promise<void> => {
    cancel();
    const runGen = ++generation;
    await task(value, runGen);
  };

  return {
    schedule(value: T): void {
      cancel();
      timer = window.setTimeout(() => {
        timer = null;
        void run(value);
      }, delayMs);
    },
    async flush(value: T): Promise<void> {
      await run(value);
    },
    nextGeneration(): number {
      return ++generation;
    },
    isLatest(gen: number): boolean {
      return gen === generation;
    },
    cancel,
  };
}
