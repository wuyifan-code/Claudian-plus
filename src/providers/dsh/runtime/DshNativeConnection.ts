import { readFile } from 'node:fs/promises';
import { request } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';

import { buildUserPreferencesAppendix } from '../../../core/prompt/mainAgent';
import type { ProviderHost } from '../../../core/providers/ProviderHost';
import { getHostnameKey, parseEnvironmentVariables } from '../../../utils/env';
import { getVaultPath } from '../../../utils/path';
import { DshRemoteClient } from '../remote/DshRemoteClient';
import { getDshProviderSettings } from '../settings';
import type { DshNativeConnection } from './DshHost';
import { buildDshLaunchArgs, getDshHome, prepareDshLaunch, resolveDshLaunchTarget } from './DshLaunch';
import { DshSubprocess } from './DshSubprocess';

export async function authenticateDshEndpoint(endpoint: string, signal?: AbortSignal): Promise<{ origin: string; cookie: string }> {
  let url: URL;
  try { url = new URL(endpoint); } catch { throw new Error('DeepSeek Harness requires a loopback endpoint.'); }
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password || url.pathname !== '/') {
    throw new Error('DeepSeek Harness requires a loopback endpoint.');
  }
  if (signal?.aborted) throw new Error('DeepSeek Harness authentication cancelled.');
  return new Promise((resolve, reject) => {
    const req = request(url, { signal, agent: false }, res => {
      res.resume();
      const cookies = res.headers['set-cookie'];
      if (res.statusCode !== 303 || !cookies?.length) {
        reject(new Error('DeepSeek Harness native authentication failed.'));
        return;
      }
      resolve({ origin: url.origin, cookie: cookies.map(cookie => cookie.split(';')[0]).join('; ') });
    });
    req.setTimeout(15000, () => req.destroy(new Error('timeout')));
    req.on('error', () => reject(new Error(signal?.aborted ? 'DeepSeek Harness authentication cancelled.' : 'DeepSeek Harness native authentication failed.')));
    req.end();
  });
}

export async function createNativeDshConnection(plugin: ProviderHost, signal?: AbortSignal): Promise<DshNativeConnection> {
  const settings = getDshProviderSettings(plugin.settings);
  if (!settings.enabled) throw new Error('Enable DeepSeek Harness before starting its native runtime.');
  const cwd = getVaultPath(plugin.app);
  if (!cwd) throw new Error('DeepSeek Harness requires a local vault.');
  const env = { ...process.env, ...parseEnvironmentVariables(plugin.getActiveEnvironmentVariables('dsh')) };
  const home = getDshHome(env, cwd);
  const configuredPath = (settings.cliPathsByHost[getHostnameKey()] ?? settings.cliPath).trim();
  if (signal?.aborted) throw new Error('DeepSeek Harness startup cancelled.');
  const target = await resolveDshLaunchTarget({ configuredPath, env, home });
  const userPreferencesBlock = buildUserPreferencesAppendix({
    userName: typeof plugin.settings.userName === 'string' ? plugin.settings.userName : undefined,
    customPrompt: typeof plugin.settings.systemPrompt === 'string' ? plugin.settings.systemPrompt : undefined,
  });
  const constitutionBlock = await (plugin.getConstitutionInjectionText?.() ?? Promise.resolve(null));
  const artifacts = await prepareDshLaunch(target.cmdlineModule, {
    inheritedOverlay: target.inheritedOverlay,
    userPreferencesBlock,
    constitutionBlock,
  });
  const runner = new DshSubprocess({
    command: target.command,
    args: buildDshLaunchArgs(target, artifacts.patchPaths),
    cwd,
    env: { ...env, ...target.environment },
  });
  let client: DshRemoteClient | undefined;
  let closing: Promise<void> | undefined;
  const dispose = () => closing ??= (async () => {
    client?.dispose();
    await runner.shutdown();
    await artifacts.dispose();
  })();
  try {
    runner.start();
    runner.stdout.resume();
    const deadline = Date.now() + settings.startupTimeoutMs;
    let endpoint: string | undefined;
    while (Date.now() < deadline && !signal?.aborted) {
      if (!runner.isAlive()) throw new Error('DeepSeek Harness exited during startup. Check its installation and native configuration.');
      try {
        const raw: unknown = JSON.parse(await readFile(artifacts.endpointPath, 'utf8'));
        if (raw && typeof raw === 'object' && 'url' in raw && typeof raw.url === 'string') { endpoint = raw.url; break; }
      } catch { /* The bridge publishes the endpoint after native initialization. */ }
      await delay(100, undefined, { signal });
    }
    if (signal?.aborted) throw new Error('DeepSeek Harness startup cancelled.');
    if (!endpoint) throw new Error('DeepSeek Harness startup timed out. Check the CLI version or increase the startup timeout.');
    const auth = await authenticateDshEndpoint(endpoint, signal);
    client = new DshRemoteClient(auth.origin, auth.cookie);
    await client.connect(signal);
    const activeClient = client;
    runner.onClose(() => activeClient.dispose());
    return { client, home, dispose };
  } catch (error) {
    await dispose();
    if (signal?.aborted) throw new Error('DeepSeek Harness startup cancelled.', { cause: error });
    throw error;
  }
}
