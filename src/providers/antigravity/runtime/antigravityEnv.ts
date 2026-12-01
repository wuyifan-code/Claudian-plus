import { getRuntimeEnvironmentText } from '../../../core/providers/providerEnvironment';
import type { ProviderHost } from '../../../core/providers/ProviderHost';
import {
  parseEnvironmentVariables,
  resolveSystemProxyEnvironment,
  resolveSystemProxyEnvironmentAsync,
} from '../../../utils/env';
import { ANTIGRAVITY_PROVIDER_ID } from './AntigravityLaunchSpec';

function resolveAntigravityCustomEnv(
  plugin: Pick<ProviderHost, 'settings'> & Partial<Pick<ProviderHost, 'getActiveEnvironmentVariables'>>,
  providerEnvironmentVariables: string,
): Record<string, string> {
  const settingsBag = plugin.settings as Record<string, unknown>;
  const activeText = typeof plugin.getActiveEnvironmentVariables === 'function'
    ? plugin.getActiveEnvironmentVariables(ANTIGRAVITY_PROVIDER_ID)
    : getRuntimeEnvironmentText(settingsBag, ANTIGRAVITY_PROVIDER_ID);
  const activeEnv = parseEnvironmentVariables(activeText);
  const providerEnv = parseEnvironmentVariables(providerEnvironmentVariables);
  return {
    ...activeEnv,
    ...providerEnv,
  };
}

/**
 * Merges shared/active environment variables, provider overrides, and resolved
 * system proxy settings into the subprocess environment passed to `agy`.
 */
export function buildAntigravitySubprocessEnv(
  plugin: Pick<ProviderHost, 'settings'> & Partial<Pick<ProviderHost, 'getActiveEnvironmentVariables'>>,
  providerEnvironmentVariables: string,
): NodeJS.ProcessEnv {
  const customEnv = resolveAntigravityCustomEnv(plugin, providerEnvironmentVariables);
  const systemProxyEnv = resolveSystemProxyEnvironment({ ...process.env, ...customEnv });
  return {
    ...process.env,
    ...systemProxyEnv,
    ...customEnv,
  };
}

/** Async variant of `buildAntigravitySubprocessEnv` that avoids blocking the UI thread. */
export async function buildAntigravitySubprocessEnvAsync(
  plugin: Pick<ProviderHost, 'settings'> & Partial<Pick<ProviderHost, 'getActiveEnvironmentVariables'>>,
  providerEnvironmentVariables: string,
): Promise<NodeJS.ProcessEnv> {
  const customEnv = resolveAntigravityCustomEnv(plugin, providerEnvironmentVariables);
  const systemProxyEnv = await resolveSystemProxyEnvironmentAsync({ ...process.env, ...customEnv });
  return {
    ...process.env,
    ...systemProxyEnv,
    ...customEnv,
  };
}
