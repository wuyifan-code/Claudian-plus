import { execFile } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { normalizeCliPathInput } from '../../../utils/path';

const runFile = promisify(execFile);

/** Executable basenames the Desktop shell ships under, in preference order. */
const DESKTOP_EXECUTABLES = ['DeepSeek Harness.exe', 'DeepSeek Harness'];
const HOST_ENTRY = ['node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'];
const REGISTRY_TIMEOUT_MS = 5_000;

export interface DshDesktopInstall {
  /** Installation root that contains `resources/` (or `Contents/` on macOS). */
  root: string;
  /** Desktop shell executable, usable in Electron's Node mode. */
  executable: string;
  /** Packaged Harness package tree (`resources/app.asar/dsh`). */
  runtimeDir: string;
  /** Desktop CLI entry inside the archive. */
  entry: string;
  /** Desktop shell version when its runtime manifest is readable. */
  version?: string;
}

function isMissing(error: unknown): boolean {
  const candidate = error as (NodeJS.ErrnoException & { message?: string }) | undefined;
  const code = candidate?.code;
  if (code === 'ENOENT' || code === 'ENOTDIR' || code === 'INVALID_PACKAGE') {
    return true;
  }
  // Electron's patched ASAR fs throws "Invalid package ..." when probing a
  // non-existent `app.asar/...` path without setting ENOENT.
  return typeof candidate?.message === 'string' && candidate.message.includes('Invalid package');
}

async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

function desktopResources(root: string, platform: NodeJS.Platform): string {
  return platform === 'darwin' ? join(root, 'Contents', 'Resources') : join(root, 'resources');
}

function desktopExecutables(root: string, platform: NodeJS.Platform): string[] {
  if (platform === 'darwin') return [join(root, 'Contents', 'MacOS', 'DeepSeek Harness')];
  return DESKTOP_EXECUTABLES.map(name => join(root, name));
}

async function inspectRoot(root: string, platform: NodeJS.Platform): Promise<DshDesktopInstall | null> {
  const resources = desktopResources(root, platform);
  if (!await isDirectory(resources)) return null;
  const runtimeDir = join(resources, 'app.asar', 'dsh');
  const entry = join(runtimeDir, ...HOST_ENTRY);
  if (!await isFile(entry)) return null;
  let executable: string | undefined;
  for (const candidate of desktopExecutables(root, platform)) {
    if (await isFile(candidate)) { executable = candidate; break; }
  }
  if (!executable) return null;
  let version: string | undefined;
  try {
    const manifest: unknown = JSON.parse(await readFile(join(resources, 'runtime', 'primary-runtime', 'runtime.json'), 'utf8'));
    if (manifest && typeof manifest === 'object' && 'desktopVersion' in manifest && typeof manifest.desktopVersion === 'string') {
      version = manifest.desktopVersion;
    }
  } catch { /* The version only annotates diagnostics. */ }
  return { root, executable, runtimeDir, entry, ...(version ? { version } : {}) };
}

/** Resolve a Desktop launcher shim such as `resources/runtime/cli/bin/dsh.cmd` to its executable's directory. */
function rootFromShim(text: string, shimPath: string): string | null {
  const match = text.match(/"?([^"\r\n]*DeepSeek Harness\.exe)"?/i);
  if (!match) return null;
  const relative = match[1].replace(/%~dp0[\\/]?/gi, '').replace(/\$PSScriptRoot[\\/]?/gi, '').replace(/\\/g, '/');
  const executable = resolve(dirname(shimPath), relative);
  return dirname(executable);
}

async function expandRootCandidates(input: string, platform: NodeJS.Platform): Promise<string[]> {
  if (platform === 'darwin' && input.endsWith('.app')) return [input];
  if (await isDirectory(input)) {
    // Accept the packaged runtime directory itself as well as an installation root.
    if (input.endsWith(join('app.asar', 'dsh'))) return [join(input, '..', '..', '..')];
    return [input];
  }
  if (await isFile(input)) {
    if (platform === 'darwin') {
      const match = input.match(/^(.*\.app)[\\/]/);
      if (match) return [match[1]];
    }
    if (/\.(?:cmd|ps1)$/i.test(input)) {
      try {
        const root = rootFromShim(await readFile(input, 'utf8'), input);
        if (root) return [root];
      } catch { return []; }
    }
    return [dirname(input)];
  }
  return [];
}

/**
 * Recognize a DeepSeek Harness Desktop installation from a path the user typed.
 *
 * Accepts the installation directory, the shell executable, a launcher shim the
 * Desktop installs for its own runtime, or the packaged `app.asar/dsh` tree.
 * Returns null for anything that is not a complete Desktop layout; an npm CLI
 * entry looks like a bare JavaScript file and never matches.
 */
export async function inspectDshDesktopInstall(
  input: string,
  platform: NodeJS.Platform = process.platform,
): Promise<DshDesktopInstall | null> {
  const normalized = normalizeCliPathInput(input, platform);
  if (!normalized) return null;
  const candidate = resolve(normalized);
  for (const root of await expandRootCandidates(candidate, platform)) {
    const install = await inspectRoot(resolve(root), platform);
    if (install) return install;
  }
  return null;
}

/** Parse `reg query ... /s` output into the install locations of matching uninstall records. */
export function parseRegistryInstallLocations(output: string): string[] {
  const roots: string[] = [];
  let values: Record<string, string> = {};
  const flush = () => {
    const name = values.DisplayName ?? '';
    const location = values.InstallLocation ?? '';
    if (name.includes('DeepSeek Harness') && location) roots.push(location);
    values = {};
  };
  for (const line of output.split(/\r?\n/)) {
    if (/^HKEY_/iu.test(line)) { flush(); continue; }
    const match = line.match(/^\s+(\S+)\s+REG_[A-Z_0-9]+\s+(.+)$/u);
    if (match) values[match[1]] = match[2].trim();
  }
  flush();
  return roots;
}

async function registryInstallRoots(): Promise<string[]> {
  const roots: string[] = [];
  for (const hive of ['HKCU', 'HKLM']) {
    const key = `${hive}\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall`;
    try {
      const { stdout } = await runFile('reg', ['query', key, '/s', '/f', 'DeepSeek Harness', '/d'], {
        timeout: REGISTRY_TIMEOUT_MS, windowsHide: true, maxBuffer: 4 * 1024 * 1024,
      });
      roots.push(...parseRegistryInstallLocations(stdout));
    } catch { /* Missing hive, no match, or reg.exe unavailable. */ }
  }
  return roots;
}

/** Conventional installation roots for the platforms the Desktop shell ships on. */
export function knownDshDesktopRoots(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const roots: string[] = [];
  const add = (root: string | undefined) => { if (root) roots.push(root); };
  if (platform === 'win32') {
    add(env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness'));
    add(env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'DeepSeek Harness'));
    add(env.ProgramFiles && join(env.ProgramFiles, 'DeepSeek Harness'));
    add(env['ProgramFiles(x86)'] && join(env['ProgramFiles(x86)'], 'DeepSeek Harness'));
    add(env.PROGRAMFILES && join(env.PROGRAMFILES, 'DeepSeek Harness'));
  } else if (platform === 'darwin') {
    add('/Applications/DeepSeek Harness.app');
    add(env.HOME && join(env.HOME, 'Applications', 'DeepSeek Harness.app'));
  } else {
    add('/opt/DeepSeek Harness');
    add('/usr/lib/deepseek-harness');
    add(env.HOME && join(env.HOME, '.local', 'share', 'deepseek-harness'));
  }
  return roots;
}

export interface DshDesktopDetectionOptions {
  /** Query the Windows uninstall registry in addition to conventional roots. */
  registry?: boolean;
}

/**
 * Find an installed Desktop shell: conventional roots first, then the Windows
 * uninstall registry so custom installation directories are still discovered.
 */
export async function detectDshDesktopInstall(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  options: DshDesktopDetectionOptions = {},
): Promise<DshDesktopInstall | null> {
  const roots = knownDshDesktopRoots(env, platform);
  if ((options.registry ?? platform === 'win32') && platform === 'win32') roots.push(...await registryInstallRoots());
  for (const root of roots) {
    const install = await inspectRoot(resolve(root), platform);
    if (install) return install;
  }
  return null;
}
