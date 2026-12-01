import * as fs from 'fs';
import * as path from 'path';

import { getEnhancedPath } from './env';
import {
  expandHomePath,
  parsePathEntries,
  parsePathEntriesForPlatform,
} from './path';

export function isExistingFile(filePath: string): boolean {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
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

export function resolveConfiguredCliPath(configuredPath: string | undefined): string | null {
  const trimmed = (configuredPath ?? '').trim();
  if (!trimmed) {
    return null;
  }

  try {
    const expandedPath = expandHomePath(trimmed);
    return isExistingFile(expandedPath) ? expandedPath : null;
  } catch {
    return null;
  }
}

export function findCliBinaryPath(
  binaryName: string,
  additionalPath?: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const binaryNames = platform === 'win32'
    ? [`${binaryName}.exe`, `${binaryName}.cmd`, binaryName]
    : [binaryName];
  const searchEntries = platform === process.platform
    ? parsePathEntries(getEnhancedPath(additionalPath))
    : parsePathEntriesForPlatform(additionalPath, platform);

  return findFirstExistingPath(searchEntries, binaryNames);
}
