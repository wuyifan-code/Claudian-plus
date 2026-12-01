import * as fs from 'fs';
import * as path from 'path';

import { getEnhancedPath } from '../../utils/env';
import { expandHomePath, parsePathEntries } from '../../utils/path';

export type CliPathError = 'not-found' | 'not-a-file' | 'not-absolute';

export interface CliPathResolution {
  /** Absolute executable path, or null when the field is empty. */
  path: string | null;
  error: CliPathError | null;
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

async function findCliBinaryPathAsync(
  binaryName: string,
  envPath?: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  const binaryNames = platform === 'win32'
    ? [`${binaryName}.exe`, `${binaryName}.cmd`, binaryName]
    : [binaryName];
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
 * Validates that a non-empty CLI path string expands to an existing file.
 */
export async function validateCliFilePath(raw: string): Promise<CliPathResolution> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { path: null, error: null };
  }

  let expanded: string;
  try {
    expanded = expandHomePath(trimmed);
  } catch {
    return { path: null, error: 'not-found' };
  }

  try {
    const stat = await fs.promises.stat(expanded);
    if (!stat.isFile()) {
      return { path: null, error: 'not-a-file' };
    }
    return { path: expanded, error: null };
  } catch {
    return { path: null, error: 'not-found' };
  }
}

/**
 * Resolves what the user typed into a provider's CLI path field asynchronously.
 *
 * A bare command name (`opencode`) is looked up on the same enhanced PATH the
 * runtime uses, so the field accepts what people actually type instead of
 * demanding an absolute path first. Anything path-like must exist and be a file.
 */
export async function resolveCliPathInput(
  raw: string,
  binaryName: string,
  envPath?: string,
): Promise<CliPathResolution> {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { path: null, error: null };
  }

  if (!looksLikePath(trimmed)) {
    const found = await findCliBinaryPathAsync(trimmed || binaryName, envPath);
    return found ? { path: found, error: null } : { path: null, error: 'not-found' };
  }

  return validateCliFilePath(trimmed);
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
  let timer: ReturnType<typeof setTimeout> | null = null;
  let generation = 0;

  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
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
      timer = setTimeout(() => {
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
