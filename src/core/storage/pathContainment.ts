import * as fs from 'node:fs';
import * as path from 'node:path';

function getPathModule(value: string): typeof path.posix {
  return value.includes('\\') || /^[A-Za-z]:/.test(value)
    ? path.win32
    : path.posix;
}

function isHostPath(pathModule: typeof path.posix): boolean {
  return process.platform === 'win32'
    ? pathModule === path.win32
    : pathModule === path.posix;
}

const REALPATH_CACHE_TTL_MS = 2000;
const REALPATH_CACHE_MAX_ENTRIES = 512;
const realpathCache = new Map<string, { resolved: string; expiresAt: number }>();

function resolveExistingPath(value: string, pathModule: typeof path.posix): string {
  if (!isHostPath(pathModule)) {
    return pathModule.resolve(value);
  }

  const now = Date.now();
  const cached = realpathCache.get(value);
  if (cached && cached.expiresAt > now) {
    return cached.resolved;
  }

  try {
    const resolved = fs.realpathSync.native(value);
    if (realpathCache.size >= REALPATH_CACHE_MAX_ENTRIES) {
      const oldestKey = realpathCache.keys().next().value;
      if (oldestKey !== undefined) {
        realpathCache.delete(oldestKey);
      }
    }
    realpathCache.set(value, { resolved, expiresAt: now + REALPATH_CACHE_TTL_MS });
    return resolved;
  } catch {
    realpathCache.delete(value);
    return pathModule.resolve(value);
  }
}

export function isPathWithinRoot(candidate: string, root: string): boolean {
  if (!candidate.trim() || !root.trim()) {
    return false;
  }

  const pathModule = getPathModule(root);
  if (getPathModule(candidate) !== pathModule) {
    return false;
  }

  const normalizedRoot = resolveExistingPath(root, pathModule);
  const normalizedCandidate = resolveExistingPath(candidate, pathModule);
  const relative = pathModule.relative(normalizedRoot, normalizedCandidate);

  return relative === '' || (
    relative !== '..'
    && !relative.startsWith(`..${pathModule.sep}`)
    && !pathModule.isAbsolute(relative)
  );
}

export function isSamePath(left: string, right: string): boolean {
  return isPathWithinRoot(left, right) && isPathWithinRoot(right, left);
}
