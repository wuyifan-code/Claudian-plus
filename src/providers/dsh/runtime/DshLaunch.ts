import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { findCliBinaryPath } from '../../../utils/cliBinaryLocator';
import { findNodeExecutable } from '../../../utils/env';
import { normalizeCliPathInput } from '../../../utils/path';
import { detectDshDesktopInstall, type DshDesktopInstall,inspectDshDesktopInstall } from './DshDesktopInstall';
import { readDesktopProviderOverlay } from './DshProfileInheritance';

export async function resolveDshNodeEntry(cliPath: string): Promise<string> {
  let entry = normalizeCliPathInput(cliPath);
  if (!entry) {
    throw new Error('Choose the npm dsh CLI or its JavaScript entry. For the Desktop app, choose its installation directory or executable instead.');
  }
  if (/\.(cmd|ps1|bat)$/i.test(entry) || (extname(entry) === '' && basename(entry).toLowerCase() === 'dsh')) {
    entry = join(dirname(entry), 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  } else if (!/\.[cm]?js$/i.test(entry)) {
    throw new Error('Choose the npm dsh CLI or its JavaScript entry. For the Desktop app, choose its installation directory or executable instead.');
  }
  try { await access(entry); } catch { throw new Error('The DeepSeek Harness CLI entry was not found.'); }
  return resolve(entry);
}

export function getDshHome(env: NodeJS.ProcessEnv, cwd: string, platform: NodeJS.Platform = process.platform): string {
  if (env.DSH_HOME?.trim()) return resolve(cwd, env.DSH_HOME.trim());
  const home = platform === 'win32' ? env.USERPROFILE : env.HOME;
  return resolve(home || homedir(), '.dsh');
}

export function sameDshHome(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/**
 * One native launch, whichever installation owns it.
 *
 * A Desktop install runs its own Electron binary in Node mode, so it needs no
 * `node` on PATH and carries the Desktop version the plugin must follow.
 */
export interface DshLaunchTarget {
  kind: 'desktop' | 'npm';
  command: string;
  /** Leading arguments placed before the launcher's own flags. */
  args: string[];
  /** Variables the launcher adds to the inherited environment. */
  environment: Record<string, string>;
  /** Absolute entry of the `dsh-cmdline` module the bridge imports. */
  cmdlineModule: string;
  /** Provider/model patch entries inherited from the Desktop profile, when present. */
  inheritedOverlay?: string;
  desktopVersion?: string;
}

export interface DshLaunchTargetOptions {
  /** Host-scoped path the user configured; empty means auto-detect. */
  configuredPath: string;
  env: NodeJS.ProcessEnv;
  home: string;
  platform?: NodeJS.Platform;
}

async function createDesktopTarget(install: DshDesktopInstall, home: string): Promise<DshLaunchTarget> {
  const cmdlineModule = join(install.runtimeDir, 'node_modules', '@deepseek-ai', 'dsh-cmdline', 'lib', 'index.js');
  try { await access(cmdlineModule); } catch {
    throw new Error('This DeepSeek Harness Desktop version does not expose the supported native runtime. Update the Desktop application.');
  }
  const inheritedOverlay = await readDesktopProviderOverlay(home);
  return {
    kind: 'desktop',
    command: install.executable,
    args: ['--expose-internals', install.entry],
    environment: { ELECTRON_RUN_AS_NODE: '1' },
    cmdlineModule,
    ...(inheritedOverlay ? { inheritedOverlay } : {}),
    ...(install.version ? { desktopVersion: install.version } : {}),
  };
}

async function createNpmTarget(configuredPath: string, env: NodeJS.ProcessEnv): Promise<DshLaunchTarget> {
  let entry: string;
  try { entry = await resolveDshNodeEntry(configuredPath); } catch (error) {
    throw new Error('The configured DeepSeek Harness path is neither a Desktop installation nor an npm CLI entry.', { cause: error });
  }
  const node = findNodeExecutable(env.PATH);
  if (!node) {
    throw new Error('The npm DeepSeek Harness CLI requires Node.js on PATH. Choose the DeepSeek Harness Desktop application instead.');
  }
  let cmdlineModule: string;
  try { cmdlineModule = createRequire(entry).resolve('@deepseek-ai/dsh-cmdline'); } catch {
    throw new Error('This DeepSeek Harness installation does not expose the supported native Web runtime.');
  }
  return { kind: 'npm', command: node, args: [entry], environment: {}, cmdlineModule };
}

/**
 * Resolve what to launch: the configured path when it is usable, otherwise a
 * detected Desktop installation, otherwise the npm CLI found on PATH.
 */
export async function resolveDshLaunchTarget(options: DshLaunchTargetOptions): Promise<DshLaunchTarget> {
  const platform = options.platform ?? process.platform;
  const configured = options.configuredPath.trim();
  if (configured) {
    const desktop = await inspectDshDesktopInstall(configured, platform);
    if (desktop) return createDesktopTarget(desktop, options.home);
    return createNpmTarget(configured, options.env);
  }
  const detected = await detectDshDesktopInstall(options.env, platform);
  if (detected) return createDesktopTarget(detected, options.home);
  const shim = findCliBinaryPath('dsh', options.env.PATH, platform);
  if (shim) return createNpmTarget(shim, options.env);
  throw new Error('Install DeepSeek Harness Desktop or the npm CLI, then choose its path in DeepSeek Harness settings.');
}

/** Bundle the launcher flags that start the plugin's own web profile. */
export function buildDshLaunchArgs(target: DshLaunchTarget, patchPaths: string[]): string[] {
  return [
    ...target.args,
    '--profile', 'web',
    ...patchPaths.flatMap(path => ['--patch', path]),
    '--no-open',
    '--port', '0',
  ];
}

export interface DshLaunchArtifacts {
  pluginPath: string;
  /** Ordered `--patch` values: the invocation overlay first, inherited Desktop routing last. */
  patchPaths: string[];
  endpointPath: string;
  dispose(): Promise<void>;
}

export interface DshLaunchOptions {
  parent?: string;
  /** Desktop provider/model patch entries copied verbatim into a second overlay layer. */
  inheritedOverlay?: string;
  /** Optional user name and custom instructions appended to persona prefix. */
  userPreferencesBlock?: string | null;
  /** Optional serialized `<agent_constitution>` block appended to persona prefix. */
  constitutionBlock?: string | null;
}

export async function prepareDshLaunch(cmdlineModule: string, options: DshLaunchOptions = {}): Promise<DshLaunchArtifacts> {
  const directory = await mkdtemp(join(options.parent ?? tmpdir(), 'claudian-plus-dsh-'));
  const pluginPath = join(directory, 'bridge.mjs');
  const patchPath = join(directory, 'overlay.json');
  const endpointPath = join(directory, 'endpoint.json');
  const source = `import { writeFile } from 'node:fs/promises';
import { exitOnStdinEnd } from ${JSON.stringify(pathToFileURL(cmdlineModule).href)};
export const name = 'claudian-plus-native-bridge';
export const inject = ['webServer', 'connection'];
export function apply(ctx) {
  exitOnStdinEnd(ctx, 'claudian-plus.stdin');
  process.stdin.resume();
  const cancel = ctx.get('appReady').onReady(() => {
    const url = ctx.connection.authenticatedUrl('http://127.0.0.1:' + ctx.webServer.port + '/');
    void writeFile(${JSON.stringify(endpointPath)}, JSON.stringify({url}), {mode:0o600}).catch(() => ctx.get('appExit')(1));
  });
  ctx.effect(() => cancel, 'claudian-plus.ready');
}
`;
  try {
    await writeFile(pluginPath, source, { mode: 0o600 });
    const personaPrefixParts = ['You are a coding agent powered by the {{model}} model.'];
    if (options.userPreferencesBlock?.trim()) {
      personaPrefixParts.push(options.userPreferencesBlock.trim());
    }
    if (options.constitutionBlock?.trim()) {
      personaPrefixParts.push(options.constitutionBlock.trim());
    }
    await writeFile(patchPath, JSON.stringify([
      { id: 'session-title-llm', disabled: true },
      { id: 'web-runtime', config: { openBrowser: false, printUrl: false, surfaceContext: false, trustedHosts: [] } },
      { insert: [
        { id: 'claudian-plus-native-bridge', name: pathToFileURL(pluginPath).href },
        { id: 'claudian-plus-preset', name: '@deepseek-ai/dsh-agent-preset', config: {
          id: 'claudian-plus', name: 'Claudian Plus',
          plugins: [
            { name: '@deepseek-ai/dsh-persona', config: {
              prefix: personaPrefixParts.join('\n\n'),
            } },
            { name: '@deepseek-ai/dsh-agent-instructions', config: { maxBytes: 65536 } },
            { name: process.platform === 'win32' ? '@deepseek-ai/dsh-tool-pwsh' : '@deepseek-ai/dsh-tool-bash' },
            { name: '@deepseek-ai/dsh-tool-fs' },
            { name: '@deepseek-ai/dsh-tool-fs-search', config: { sampleOverCapGlobResults: false } },
          ],
        } },
      ] },
    ]), { mode: 0o600 });
    const patchPaths = [patchPath];
    if (options.inheritedOverlay) {
      const inheritedPath = join(directory, 'desktop.yaml');
      await writeFile(inheritedPath, options.inheritedOverlay, { mode: 0o600 });
      patchPaths.push(inheritedPath);
    }
    return { pluginPath, patchPaths, endpointPath, dispose: () => rm(directory, { recursive: true, force: true }) };
  } catch (error) {
    await rm(directory, { recursive: true, force: true });
    throw error;
  }
}
