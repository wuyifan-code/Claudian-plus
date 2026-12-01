import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import {
  findFirstExistingPath,
  isExistingDirectory,
  isExistingFile,
  isWindowsDriveOrUncPath,
} from '../../../utils/cliBinaryLocator';
import {
  normalizeCliPathInput,
  parsePathEntries,
  resolveNvmDefaultBin,
} from '../../../utils/path';

const CLAUDE_CODE_PACKAGE_SEGMENTS = ['node_modules', '@anthropic-ai', 'claude-code'];
const CLAUDE_CODE_NODE_ENTRYPOINTS = ['cli-wrapper.cjs', 'cli.js'];

function getEnvValue(name: string): string | undefined {
  return process.env[name];
}

function dedupePaths(entries: string[]): string[] {
  const seen = new Set<string>();
  return entries.filter(entry => {
    const key = process.platform === 'win32' ? entry.toLowerCase() : entry;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function findClaudeCodeNodeEntrypoint(packageRoot: string): string | null {
  for (const entrypoint of CLAUDE_CODE_NODE_ENTRYPOINTS) {
    const candidate = path.join(packageRoot, entrypoint);
    if (isExistingFile(candidate)) {
      return candidate;
    }
  }

  return null;
}

function resolveClaudeCodeEntrypointNearPathEntry(entry: string, isWindows: boolean): string | null {
  const directCandidate = findClaudeCodeNodeEntrypoint(
    path.join(entry, ...CLAUDE_CODE_PACKAGE_SEGMENTS)
  );
  if (directCandidate) {
    return directCandidate;
  }

  const baseName = path.basename(entry).toLowerCase();
  if (baseName === 'bin') {
    const prefix = path.dirname(entry);
    const packageParent = isWindows ? prefix : path.join(prefix, 'lib');
    const candidate = findClaudeCodeNodeEntrypoint(
      path.join(packageParent, ...CLAUDE_CODE_PACKAGE_SEGMENTS)
    );
    if (candidate) {
      return candidate;
    }
  }

  return null;
}

function resolveClaudeCodeEntrypointFromPathEntries(entries: string[], isWindows: boolean): string | null {
  for (const entry of entries) {
    const candidate = resolveClaudeCodeEntrypointNearPathEntry(entry, isWindows);
    if (candidate) {
      return candidate;
    }
  }
  return null;
}

function resolveClaudeFromPathEntries(
  entries: string[],
  isWindows: boolean
): string | null {
  if (entries.length === 0) {
    return null;
  }

  if (!isWindows) {
    const unixCandidate = findFirstExistingPath(entries, ['claude']);
    return unixCandidate;
  }

  const exeCandidate = findFirstExistingPath(entries, ['claude.exe', 'claude']);
  if (exeCandidate) {
    return exeCandidate;
  }

  const packageEntrypoint = resolveClaudeCodeEntrypointFromPathEntries(entries, isWindows);
  if (packageEntrypoint) {
    return packageEntrypoint;
  }

  return null;
}

/**
 * Existence check that survives an unreadable path.
 *
 * `getNpmGlobalPrefix` runs on the CLI-resolution path, where a permission
 * error on `%APPDATA%\npm` must degrade to "no prefix" instead of aborting
 * resolution with an exception.
 */
function directoryExists(directoryPath: string): boolean {
  try {
    return fs.existsSync(directoryPath);
  } catch {
    return false;
  }
}

function getNpmGlobalPrefix(): string | null {
  if (process.env.npm_config_prefix) {
    return process.env.npm_config_prefix;
  }

  if (process.platform === 'win32') {
    const appDataNpm = process.env.APPDATA
      ? path.join(process.env.APPDATA, 'npm')
      : null;
    if (appDataNpm && directoryExists(appDataNpm)) {
      return appDataNpm;
    }
  }

  return null;
}

function addClaudeCodeEntrypointPaths(paths: string[], packageParent: string): void {
  const packageRoot = path.join(packageParent, ...CLAUDE_CODE_PACKAGE_SEGMENTS);
  for (const entrypoint of CLAUDE_CODE_NODE_ENTRYPOINTS) {
    paths.push(path.join(packageRoot, entrypoint));
  }
}

function getNpmClaudeCodeEntrypointPaths(): string[] {
  const homeDir = os.homedir();
  const isWindows = process.platform === 'win32';
  const entrypointPaths: string[] = [];

  if (isWindows) {
    addClaudeCodeEntrypointPaths(entrypointPaths, path.join(homeDir, 'AppData', 'Roaming', 'npm'));

    const npmPrefix = getNpmGlobalPrefix();
    if (npmPrefix) {
      addClaudeCodeEntrypointPaths(entrypointPaths, npmPrefix);
    }

    const programFiles = process.env.ProgramFiles || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';

    addClaudeCodeEntrypointPaths(entrypointPaths, path.join(programFiles, 'nodejs', 'node_global'));
    addClaudeCodeEntrypointPaths(entrypointPaths, path.join(programFilesX86, 'nodejs', 'node_global'));
    addClaudeCodeEntrypointPaths(entrypointPaths, path.join('D:', 'Program Files', 'nodejs', 'node_global'));
  } else {
    addClaudeCodeEntrypointPaths(entrypointPaths, path.join(homeDir, '.npm-global', 'lib'));
    addClaudeCodeEntrypointPaths(entrypointPaths, '/usr/local/lib');
    addClaudeCodeEntrypointPaths(entrypointPaths, '/usr/lib');

    if (process.env.npm_config_prefix) {
      addClaudeCodeEntrypointPaths(entrypointPaths, path.join(process.env.npm_config_prefix, 'lib'));
    }
  }

  return entrypointPaths;
}

export function findClaudeCLIPath(pathValue?: string): string | null {
  const homeDir = os.homedir();
  const isWindows = process.platform === 'win32';

  const customEntries = dedupePaths(parsePathEntries(pathValue));

  if (customEntries.length > 0) {
    const customResolution = resolveClaudeFromPathEntries(customEntries, isWindows);
    if (customResolution) {
      return customResolution;
    }
  }

  // On Windows, prefer native .exe, then Node-backed package entrypoints. Avoid .cmd fallback
  // because it requires shell: true and breaks SDK stdio streaming.
  if (isWindows) {
    const exePaths: string[] = [
      path.join(homeDir, '.claude', 'local', 'claude.exe'),
      path.join(homeDir, 'AppData', 'Local', 'Claude', 'claude.exe'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Claude', 'claude.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Claude', 'claude.exe'),
      path.join(homeDir, '.local', 'bin', 'claude.exe'),
    ];

    for (const p of exePaths) {
      if (isExistingFile(p)) {
        return p;
      }
    }

    const packageEntrypointPaths = getNpmClaudeCodeEntrypointPaths();
    for (const p of packageEntrypointPaths) {
      if (isExistingFile(p)) {
        return p;
      }
    }

  }

  const commonPaths: string[] = [
    path.join(homeDir, '.claude', 'local', 'claude'),
    path.join(homeDir, '.local', 'bin', 'claude'),
    path.join(homeDir, '.volta', 'bin', 'claude'),
    path.join(homeDir, '.asdf', 'shims', 'claude'),
    path.join(homeDir, '.asdf', 'bin', 'claude'),
    '/usr/local/bin/claude',
    '/opt/homebrew/bin/claude',
    path.join(homeDir, 'bin', 'claude'),
    path.join(homeDir, '.npm-global', 'bin', 'claude'),
  ];

  const npmPrefix = getNpmGlobalPrefix();
  if (npmPrefix) {
    commonPaths.push(path.join(npmPrefix, 'bin', 'claude'));
  }

  // NVM: resolve default version bin when NVM_BIN env var is not available (GUI apps)
  const nvmBin = resolveNvmDefaultBin(homeDir);
  if (nvmBin) {
    commonPaths.push(path.join(nvmBin, 'claude'));
  }

  for (const p of commonPaths) {
    if (isExistingFile(p)) {
      return p;
    }
  }

  if (!isWindows) {
    const packageEntrypointPaths = getNpmClaudeCodeEntrypointPaths();
    for (const p of packageEntrypointPaths) {
      if (isExistingFile(p)) {
        return p;
      }
    }
  }

  const envEntries = dedupePaths(parsePathEntries(getEnvValue('PATH')));
  if (envEntries.length > 0) {
    const envResolution = resolveClaudeFromPathEntries(envEntries, isWindows);
    if (envResolution) {
      return envResolution;
    }
  }

  return null;
}

/**
 * Resolves a user-configured Claude CLI path.
 *
 * Strips surrounding quotes, expands env vars / `~`, and on Windows resolves
 * directories or npm shims (`claude`, `claude.cmd`, `claude.ps1`) to a
 * spawnable `claude.exe` or `@anthropic-ai/claude-code` Node entrypoint so
 * pasting `where claude` / `Get-Command claude` output works reliably.
 */
export function resolveConfiguredClaudeCliPath(
  configuredPath: string | undefined,
  options: { allowDirectory?: boolean; platform?: NodeJS.Platform } = {},
): string | null {
  const platform = options.platform ?? process.platform;
  const normalized = normalizeCliPathInput(configuredPath, platform);
  if (!normalized) {
    return null;
  }

  const isWindows = platform === 'win32';
  try {
    if (options.allowDirectory && isExistingDirectory(normalized)) {
      const directExe = findFirstExistingPath(
        [normalized],
        isWindows ? ['claude.exe'] : ['claude'],
      );
      if (directExe) {
        return directExe;
      }
      return resolveClaudeCodeEntrypointNearPathEntry(normalized, isWindows);
    }

    if (isWindows && isWindowsDriveOrUncPath(normalized)) {
      const ext = path.extname(normalized).toLowerCase();
      if (ext === '.cmd' || ext === '.ps1' || ext === '.bat' || ext === '') {
        const dir = path.dirname(normalized);
        const siblingExe = path.join(dir, 'claude.exe');
        if (isExistingFile(siblingExe)) {
          return siblingExe;
        }
        const nodeEntrypoint = resolveClaudeCodeEntrypointNearPathEntry(dir, true);
        if (nodeEntrypoint) {
          return nodeEntrypoint;
        }
      }
    }

    return isExistingFile(normalized) ? normalized : null;
  } catch {
    return null;
  }
}
