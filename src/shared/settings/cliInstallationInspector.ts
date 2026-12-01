import { spawn } from 'node:child_process';
import * as fs from 'node:fs';

import { cliPathRequiresNode, findNodeExecutable, getEnhancedPath } from '../../utils/env';
import { normalizeCliPathInput } from '../../utils/path';
import {
  resolveWindowsCmdShimSpawnSpec,
  terminateSpawnedProcess,
  type WindowsCmdShimSpawnSpec,
} from '../../utils/windowsCmdShim';

const DEFAULT_PROBE_TIMEOUT_MS = 4_000;
const MAX_PROBE_OUTPUT_BYTES = 16_384;
const SEMVER_PATTERN = /\bv?(\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?)\b/u;

export interface CliInstallationInfo {
  status: 'found' | 'missing';
  /** Active resolved executable or installation path, or null when missing. */
  path: string | null;
  /** Parsed semver version (e.g. "2.1.78"), or null when unavailable or skipped. */
  version: string | null;
  /** Whether the active path came from an explicit user override or auto-detection. */
  source: 'custom' | 'auto';
  /** Optional supplementary label (e.g. "WSL" or "Desktop"). */
  detail?: string;
}

export interface ProbeCliVersionOptions {
  args?: string[];
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  cwd?: string;
}

export interface InspectCliInstallationOptions {
  /** Resolves the active path using the provider's real CLI resolver. */
  resolvePath: () => Promise<string | null> | string | null;
  /** Raw user-configured path (host override or legacy) for source attribution. */
  configuredPath?: string;
  /** Extra environment variables passed to the CLI (e.g. custom PATH). */
  env?: Record<string, string | undefined>;
  /** Arguments passed for version probing (defaults to `['--version']`). */
  args?: string[];
  /** Whether to spawn the resolved CLI to extract its version (defaults to true). */
  probeVersion?: boolean;
  /** Timeout for the version subprocess in ms (defaults to 4000). */
  timeoutMs?: number;
  /** Allow resolved path to be a directory (e.g. Desktop app root). */
  allowDirectoryPath?: boolean;
  /** Skip host filesystem stat check (e.g. WSL Linux command names). */
  skipHostFileCheck?: boolean;
  /** Pre-known version (e.g. read from a Desktop manifest without spawning). */
  versionOverride?: string | null;
  /** Optional custom version prober (e.g. WSL command probe). */
  customProbeVersion?: (resolvedPath: string) => Promise<string | null>;
  /** Optional supplementary label rendered alongside the status. */
  detail?: string;
}

/** Extracts a semantic version token from CLI `--version` output. */
export function extractCliVersion(output: string | null | undefined): string | null {
  if (!output) return null;
  return output.match(SEMVER_PATTERN)?.[1] ?? null;
}

function buildProbeSpawnSpec(
  executablePath: string,
  args: string[],
  enhancedPath: string,
): WindowsCmdShimSpawnSpec | null {
  if (cliPathRequiresNode(executablePath)) {
    const nodeBinary = findNodeExecutable(enhancedPath);
    if (!nodeBinary) {
      return null;
    }
    return {
      command: nodeBinary,
      args: [executablePath, ...args],
    };
  }

  return resolveWindowsCmdShimSpawnSpec({
    command: executablePath,
    args,
  });
}

/**
 * Runs a short, bounded `--version` subprocess against a resolved CLI binary
 * and returns the parsed semantic version or null on timeout / failure.
 */
export async function probeCliVersion(
  executablePath: string,
  options: ProbeCliVersionOptions = {},
): Promise<string | null> {
  const args = options.args ?? ['--version'];
  const timeoutMs = options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS;
  const baseEnv: Record<string, string | undefined> = {
    ...process.env,
    ...(options.env ?? {}),
  };
  const enhancedPath = getEnhancedPath(baseEnv.PATH, executablePath);
  const spawnSpec = buildProbeSpawnSpec(executablePath, args, enhancedPath);
  if (!spawnSpec) {
    return null;
  }

  const spawnEnv: NodeJS.ProcessEnv = {
    ...baseEnv,
    PATH: enhancedPath,
  };

  return new Promise<string | null>((resolve) => {
    let settled = false;
    let totalBytes = 0;
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];
    let timer: number | null = null;
    let activeChild: ReturnType<typeof spawn>;

    const finish = (result: string | null): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      resolve(result);
    };

    try {
      activeChild = spawn(spawnSpec.command, spawnSpec.args, {
        cwd: options.cwd ?? process.cwd(),
        env: spawnEnv,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        ...(spawnSpec.windowsVerbatimArguments ? { windowsVerbatimArguments: true } : {}),
      });
    } catch {
      finish(null);
      return;
    }

    timer = window.setTimeout(() => {
      terminateSpawnedProcess(activeChild, 'SIGTERM', spawn, spawnSpec);
      finish(null);
    }, timeoutMs);

    const captureChunk = (target: Buffer[], chunk: Buffer | string): void => {
      if (settled) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : chunk;
      totalBytes += buf.length;
      if (totalBytes <= MAX_PROBE_OUTPUT_BYTES) {
        target.push(buf);
      }
    };

    activeChild.stdout?.on('data', (chunk: Buffer | string) => captureChunk(stdoutChunks, chunk));
    activeChild.stderr?.on('data', (chunk: Buffer | string) => captureChunk(stderrChunks, chunk));
    activeChild.on('error', () => finish(null));
    activeChild.on('close', (code) => {
      const stdoutText = Buffer.concat(stdoutChunks).toString('utf8');
      const stderrText = Buffer.concat(stderrChunks).toString('utf8');
      if (code === 0) {
        finish(extractCliVersion(stdoutText) ?? extractCliVersion(stderrText));
        return;
      }
      finish(null);
    });
  });
}

async function pathExistsOnHost(targetPath: string, allowDirectory: boolean): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(targetPath);
    return allowDirectory ? (stat.isFile() || stat.isDirectory()) : stat.isFile();
  } catch {
    return false;
  }
}

/**
 * Inspects a provider's active CLI installation using its real resolver and
 * optional bounded version probe. Never throws.
 */
export async function inspectCliInstallation(
  options: InspectCliInstallationOptions,
): Promise<CliInstallationInfo> {
  const configuredNormalized = normalizeCliPathInput(options.configuredPath);
  const source: 'custom' | 'auto' = configuredNormalized ? 'custom' : 'auto';

  let resolvedPath: string | null;
  try {
    resolvedPath = (await options.resolvePath())?.trim() || null;
  } catch {
    return {
      status: 'missing',
      path: null,
      version: null,
      source,
      ...(options.detail ? { detail: options.detail } : {}),
    };
  }

  if (!resolvedPath) {
    return {
      status: 'missing',
      path: null,
      version: null,
      source: 'auto',
      ...(options.detail ? { detail: options.detail } : {}),
    };
  }

  if (!options.skipHostFileCheck) {
    const exists = await pathExistsOnHost(resolvedPath, options.allowDirectoryPath === true);
    if (!exists) {
      return {
        status: 'missing',
        path: null,
        version: null,
        source,
        ...(options.detail ? { detail: options.detail } : {}),
      };
    }
  }

  let version: string | null = options.versionOverride ?? null;
  if (version === null && options.probeVersion !== false) {
    try {
      version = options.customProbeVersion
        ? await options.customProbeVersion(resolvedPath)
        : await probeCliVersion(resolvedPath, {
            args: options.args,
            env: options.env,
            timeoutMs: options.timeoutMs,
          });
    } catch {
      version = null;
    }
  }

  return {
    status: 'found',
    path: resolvedPath,
    version,
    source,
    ...(options.detail ? { detail: options.detail } : {}),
  };
}
