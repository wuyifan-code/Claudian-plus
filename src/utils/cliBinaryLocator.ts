import * as fs from 'fs';
import * as path from 'path';

import { getEnhancedPath } from './env';
import {
  normalizeCliPathInput,
  parsePathEntries,
  parsePathEntriesForPlatform,
} from './path';

export interface ResolveConfiguredCliPathOptions {
  binaryName?: string;
  platform?: NodeJS.Platform;
}

export function isWindowsDriveOrUncPath(filePath: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(filePath) || filePath.startsWith('\\\\');
}

export function isExistingFile(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

export function isExistingDirectory(dirPath: string): boolean {
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function getCliBinaryCandidates(
  binaryName: string,
  platform: NodeJS.Platform = process.platform,
): string[] {
  return platform === 'win32'
    ? [`${binaryName}.exe`, `${binaryName}.cmd`, `${binaryName}.bat`, binaryName]
    : [binaryName];
}

export function findFirstExistingPath(entries: string[], candidates: string[]): string | null {
  for (const dir of entries) {
    if (!dir) continue;

    for (const candidateName of candidates) {
      const candidate = path.join(dir, candidateName);
      if (isExistingFile(candidate)) {
        return candidate;
      }
    }
  }

  return null;
}

/**
 * On Windows, `where` returns extensionless POSIX npm shims first and
 * PowerShell `Get-Command` returns `.ps1` shims first — neither can be spawned
 * directly by Node `child_process`. When a Windows path points to one of those
 * shims and a sibling `.exe`, `.cmd`, or `.bat` exists, prefer that executable.
 */
function resolveWindowsSpawnableSibling(filePath: string): string | null {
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
    if (isExistingFile(candidate)) {
      return candidate;
    }
  }

  return null;
}

export function resolveConfiguredCliPath(
  configuredPath: string | undefined,
  options: ResolveConfiguredCliPathOptions = {},
): string | null {
  const platform = options.platform ?? process.platform;
  const normalized = normalizeCliPathInput(configuredPath, platform);
  if (!normalized) {
    return null;
  }

  try {
    if (platform === 'win32') {
      const sibling = resolveWindowsSpawnableSibling(normalized);
      if (sibling) {
        return sibling;
      }
    }

    return isExistingFile(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

export function findCliBinaryPath(
  binaryName: string,
  additionalPath?: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const binaryNames = getCliBinaryCandidates(binaryName, platform);
  const searchEntries = platform === process.platform
    ? parsePathEntries(getEnhancedPath(additionalPath))
    : parsePathEntriesForPlatform(additionalPath, platform);

  return findFirstExistingPath(searchEntries, binaryNames);
}
