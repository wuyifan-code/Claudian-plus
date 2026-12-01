import * as os from 'os';
import * as path from 'path';

import {
  findCliBinaryPath,
  findFirstExistingPath,
  resolveConfiguredCliPath,
} from '../../../utils/cliBinaryLocator';
import { parseEnvironmentVariables } from '../../../utils/env';
import { parsePathEntriesForPlatform } from '../../../utils/path';
import type { CodexInstallationMethod } from '../settings';
import type { CodexExecutionTarget } from './codexLaunchTypes';

export function isWindowsStyleCliReference(value: string | null | undefined): boolean {
  const trimmed = (value ?? '').trim();
  if (!trimmed) {
    return false;
  }

  return /^[A-Za-z]:[\\/]/.test(trimmed)
    || trimmed.startsWith('\\\\')
    || /\.(?:exe|cmd|bat|ps1)$/i.test(trimmed);
}

export function findCodexBinaryPath(
  additionalPath?: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const explicitPathBinary = findFirstExistingPath(
    // `platform` selects executable names, but the directories are read from
    // the host filesystem. Keep the host Windows delimiter so drive paths
    // (`C:\...`) are never split on `:` when probing a non-Windows target.
    parsePathEntriesForPlatform(additionalPath, platform, {
      respectHostWindowsDelimiter: true,
      translateMsys: false,
    }),
    getCodexBinaryNames(platform),
  );
  if (explicitPathBinary) {
    return explicitPathBinary;
  }

  const preferredBinary = findFirstExistingPath(
    getPreferredCodexBinaryDirs(platform),
    getCodexBinaryNames(platform),
  );
  if (preferredBinary) {
    return preferredBinary;
  }

  return findCliBinaryPath('codex', additionalPath, platform);
}

function getCodexBinaryNames(platform: NodeJS.Platform): string[] {
  return platform === 'win32'
    ? ['codex.exe', 'codex.cmd', 'codex.bat', 'codex']
    : ['codex'];
}

function getPreferredCodexBinaryDirs(platform: NodeJS.Platform): string[] {
  const home = getHomeDir();

  if (platform === 'darwin') {
    return [
      path.join(home, 'Applications', 'Codex.app', 'Contents', 'Resources'),
      '/Applications/Codex.app/Contents/Resources',
      path.join(home, 'Applications', 'Codex.app', 'Contents', 'MacOS'),
      '/Applications/Codex.app/Contents/MacOS',
      path.join(home, '.local', 'bin'),
    ];
  }

  if (platform !== 'win32') {
    return [
      path.join(home, '.local', 'bin'),
    ];
  }

  return [
    path.join(home, '.local', 'bin'),
  ];
}

function getHomeDir(): string {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

export function resolveCodexCliPath(
  hostnamePath: string | undefined,
  legacyPath: string | undefined,
  envText: string,
  options: {
    executionTarget?: CodexExecutionTarget;
    installationMethod?: CodexInstallationMethod;
    hostPlatform?: NodeJS.Platform;
  } = {},
): string | null {
  const hostPlatform = options.hostPlatform ?? process.platform;
  const isWslTarget = options.executionTarget
    ? options.executionTarget.method === 'wsl'
    : hostPlatform === 'win32' && options.installationMethod === 'wsl';

  if (isWslTarget) {
    const configuredCommand = [hostnamePath, legacyPath]
      .map(value => (value ?? '').trim())
      .find(value => value.length > 0 && !isWindowsStyleCliReference(value));
    return configuredCommand || 'codex';
  }

  const configuredHostnamePath = resolveConfiguredCliPath(hostnamePath, {
    binaryName: 'codex',
    platform: hostPlatform,
  });
  if (configuredHostnamePath) {
    return configuredHostnamePath;
  }

  const configuredLegacyPath = resolveConfiguredCliPath(legacyPath, {
    binaryName: 'codex',
    platform: hostPlatform,
  });
  if (configuredLegacyPath) {
    return configuredLegacyPath;
  }

  const customEnv = parseEnvironmentVariables(envText || '');
  return findCodexBinaryPath(customEnv.PATH, hostPlatform);
}
