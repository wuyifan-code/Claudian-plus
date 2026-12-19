import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  buildDshLaunchArgs,
  getDshHome,
  prepareDshLaunch,
  resolveDshLaunchTarget,
  resolveDshNodeEntry,
} from '@/providers/dsh/runtime/DshLaunch';

async function writeFileAt(path: string, contents = ''): Promise<void> {
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, contents);
}

async function createDesktopInstall(root: string): Promise<void> {
  await writeFileAt(join(root, 'DeepSeek Harness.exe'));
  await writeFileAt(join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js'));
  await writeFileAt(join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-cmdline', 'lib', 'index.js'));
}

async function createNpmInstall(root: string): Promise<string> {
  const entry = join(root, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
  await writeFileAt(entry);
  await writeFileAt(join(root, 'node_modules', '@deepseek-ai', 'dsh-cmdline', 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-cmdline', main: 'lib/index.js',
  }));
  await writeFileAt(join(root, 'node_modules', '@deepseek-ai', 'dsh-cmdline', 'lib', 'index.js'));
  return entry;
}

describe('native DSH launch boundary', () => {
  let directory: string;
  beforeEach(async () => { directory = await mkdtemp(join(tmpdir(), 'dsh-launch-test-')); });
  afterEach(async () => { await rm(directory, { recursive: true, force: true }); });

  it('resolves npm command shims to the owning JS entry without invoking a shell', async () => {
    const entry = join(directory, 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js');
    await mkdir(join(entry, '..'), { recursive: true });
    await writeFile(entry, '');
    expect(await resolveDshNodeEntry(join(directory, 'dsh.cmd'))).toBe(entry);
    expect(await resolveDshNodeEntry(join(directory, 'dsh.ps1'))).toBe(entry);
    expect(await resolveDshNodeEntry(entry)).toBe(entry);
  });

  it('rejects unsupported or missing executables instead of spawning them', async () => {
    await expect(resolveDshNodeEntry(join(directory, 'Desktop.exe'))).rejects.toThrow('CLI');
    await expect(resolveDshNodeEntry(join(directory, 'missing.cmd'))).rejects.toThrow('entry');
  });

  it('uses native Windows home identity and resolves relative DSH_HOME from the vault', () => {
    expect(getDshHome({ USERPROFILE: directory, HOME: '/wrong' }, directory, 'win32')).toBe(join(directory, '.dsh'));
    expect(getDshHome({ DSH_HOME: 'local' }, directory)).toBe(join(directory, 'local'));
  });

  it('launches a Desktop install in Electron node mode and inherits its provider routing', async () => {
    const root = join(directory, 'DeepSeek Harness');
    await createDesktopInstall(root);
    await writeFileAt(join(directory, 'profiles', 'desktop', 'cordis.patch.yml'), '- id: llm-pi-ai\n  config:\n    providers: {}\n');
    const target = await resolveDshLaunchTarget({
      configuredPath: root,
      env: { PATH: '' } as NodeJS.ProcessEnv,
      home: directory,
    });
    expect(target).toEqual({
      kind: 'desktop',
      command: join(root, 'DeepSeek Harness.exe'),
      args: ['--expose-internals', join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-desktop-host', 'lib', 'cli.js')],
      environment: { ELECTRON_RUN_AS_NODE: '1' },
      cmdlineModule: join(root, 'resources', 'app.asar', 'dsh', 'node_modules', '@deepseek-ai', 'dsh-cmdline', 'lib', 'index.js'),
      inheritedOverlay: '- id: llm-pi-ai\n  config:\n    providers: {}\n',
    });
  });

  it('falls back to the npm CLI layout when the configured path is its JS entry', async () => {
    const entry = await createNpmInstall(join(directory, 'npm'));
    const bin = join(directory, 'bin');
    await writeFileAt(join(bin, process.platform === 'win32' ? 'node.exe' : 'node'));
    const target = await resolveDshLaunchTarget({
      configuredPath: entry, env: { PATH: bin } as NodeJS.ProcessEnv, home: directory,
    });
    expect(target.kind).toBe('npm');
    expect(target.command).toBe(join(bin, process.platform === 'win32' ? 'node.exe' : 'node'));
    expect(target.args).toEqual([entry]);
    expect(target.environment).toEqual({});
    expect(target.inheritedOverlay).toBeUndefined();
  });

  it('places the invocation overlay before the inherited Desktop layer and keeps launcher flags ordered', async () => {
    const launch = await prepareDshLaunch('/native/cmdline.js', {
      parent: directory, inheritedOverlay: '- id: llm-pi-ai\n',
    });
    try {
      expect(launch.patchPaths).toHaveLength(2);
      expect(launch.patchPaths[0]).toMatch(/overlay\.json$/);
      expect(launch.patchPaths[1]).toMatch(/desktop\.yaml$/);
      expect(await readFile(launch.patchPaths[1], 'utf8')).toBe('- id: llm-pi-ai\n');
      const args = buildDshLaunchArgs({
        kind: 'desktop', command: 'exe', args: ['--expose-internals', 'entry'],
        environment: {}, cmdlineModule: 'cmdline',
      }, launch.patchPaths);
      expect(args).toEqual([
        '--expose-internals', 'entry', '--profile', 'web',
        '--patch', launch.patchPaths[0], '--patch', launch.patchPaths[1],
        '--no-open', '--port', '0',
      ]);
    } finally { await launch.dispose(); }
  });

  it('writes only a temporary invocation overlay with native readiness and EOF shutdown', async () => {
    const launch = await prepareDshLaunch('/native/cmdline.js', { parent: directory });
    try {
      const overlay = JSON.parse(await readFile(launch.patchPaths[0], 'utf8'));
      expect(overlay.find((row: { id: string }) => row.id === 'web-runtime').config).toMatchObject({ openBrowser: false, printUrl: false });
      const preset = overlay.flatMap((row: { insert?: unknown[] }) => row.insert ?? []).find((row: { id: string }) => row.id === 'claudian-plus-preset');
      expect(preset.config).toMatchObject({ id: 'claudian-plus' });
      expect(preset.config.plugins.map((row: { name: string }) => row.name)).toContain('@deepseek-ai/dsh-tool-fs');
      const persona = preset.config.plugins.find((row: { name: string }) => row.name === '@deepseek-ai/dsh-persona');
      expect(persona.config.prefix).toContain('{{model}}');
      expect(persona.config.suffix).toBeUndefined();
      const source = await readFile(launch.pluginPath, 'utf8');
      expect(source).toContain('exitOnStdinEnd');
      expect(source).toContain('onReady');
      expect(source).toContain('process.stdin.resume()');
    } finally { await launch.dispose(); }
  });

  it('appends userPreferencesBlock before constitutionBlock inside the DSH persona prefix', async () => {
    const launch = await prepareDshLaunch('/native/cmdline.js', {
      parent: directory,
      userPreferencesBlock: '## User Context\n\nYou are collaborating with **零五**.\n\n## Custom Instructions\n\nStay concise.',
      constitutionBlock: '<agent_constitution folder="Agent" hash="abc"><soul>Rule</soul></agent_constitution>',
    });
    try {
      const overlay = JSON.parse(await readFile(launch.patchPaths[0], 'utf8'));
      const preset = overlay.flatMap((row: { insert?: unknown[] }) => row.insert ?? []).find((row: { id: string }) => row.id === 'claudian-plus-preset');
      const persona = preset.config.plugins.find((row: { name: string }) => row.name === '@deepseek-ai/dsh-persona');
      expect(persona.config.prefix).toContain('## User Context');
      expect(persona.config.prefix).toContain('**零五**');
      expect(persona.config.prefix).toContain('## Custom Instructions');
      expect(persona.config.prefix).toContain('<agent_constitution');
      expect(persona.config.prefix.indexOf('## User Context')).toBeLessThan(
        persona.config.prefix.indexOf('<agent_constitution'),
      );
    } finally { await launch.dispose(); }
  });
});
