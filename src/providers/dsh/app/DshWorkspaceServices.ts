import { getRuntimeEnvironmentText } from '../../../core/providers/providerEnvironment';
import type { ProviderHost } from '../../../core/providers/ProviderHost';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type {
  ProviderCliResolver,
  ProviderWorkspaceRegistration,
  ProviderWorkspaceServices,
} from '../../../core/providers/types';
import { findCliBinaryPath, resolveConfiguredCliPath } from '../../../utils/cliBinaryLocator';
import { getHostnameKey, parseEnvironmentVariables } from '../../../utils/env';
import { isRecord } from '../../../utils/guards';
import type { DshModel } from '../models';
import { detectDshDesktopInstall, inspectDshDesktopInstall } from '../runtime/DshDesktopInstall';
import { DshHost } from '../runtime/DshHost';
import { resolveDshNodeEntry } from '../runtime/DshLaunch';
import { createNativeDshConnection } from '../runtime/DshNativeConnection';
import { getDshProviderSettings, updateDshProviderSettings } from '../settings';

export interface DshWorkspaceServices extends ProviderWorkspaceServices {
  dshHost: DshHost;
  refreshModelCatalog(): Promise<{ changed: boolean; persistedSettingsChanged?: boolean; diagnostics?: string }>;
  dispose(): Promise<void>;
}

class DshCliResolver implements ProviderCliResolver {
  private lastKey = '';
  private cached: string | null = null;
  private hasCache = false;

  async resolveFromSettings(settings: Record<string, unknown>): Promise<string | null> {
    const providerSettings = getDshProviderSettings(settings);
    const hostnamePath = (providerSettings.cliPathsByHost[getHostnameKey()] ?? '').trim();
    const legacyPath = providerSettings.cliPath.trim();
    const envText = getRuntimeEnvironmentText(settings, 'dsh');
    const cacheKey = `${hostnamePath}\0${legacyPath}\0${envText}`;
    if (this.hasCache && cacheKey === this.lastKey) {
      return this.cached;
    }

    const customEnv = parseEnvironmentVariables(envText);
    const env = { ...process.env, ...customEnv };
    const configured = hostnamePath || legacyPath;
    let resolved: string | null;
    if (configured) {
      let desktop;
      try {
        desktop = await inspectDshDesktopInstall(configured);
      } catch {
        desktop = null;
      }
      if (desktop) {
        resolved = desktop.root;
      } else {
        try {
          resolved = await resolveDshNodeEntry(configured);
        } catch {
          resolved = resolveConfiguredCliPath(configured, { binaryName: 'dsh' });
        }
      }
    } else {
      let desktop;
      try {
        desktop = await detectDshDesktopInstall(env);
      } catch {
        desktop = null;
      }
      resolved = desktop?.root ?? findCliBinaryPath('dsh', customEnv.PATH);
    }

    this.lastKey = cacheKey;
    this.cached = resolved;
    this.hasCache = true;
    return resolved;
  }

  reset(): void {
    this.lastKey = '';
    this.cached = null;
    this.hasCache = false;
  }
}
function malformedCatalog(): never {
  throw new Error('Malformed DeepSeek Harness native model catalog.');
}

function configurationKey(settings: Record<string, unknown>): string {
  const current = getDshProviderSettings(settings);
  const environment = Object.entries(parseEnvironmentVariables(getRuntimeEnvironmentText(settings, 'dsh')))
    .sort(([left], [right]) => left.localeCompare(right));
  return JSON.stringify([current.cliPath, current.cliPathsByHost, environment]);
}

interface CatalogFailure {
  id: string;
  name: string;
  message: string;
}

function readCatalogFailures(value: unknown): CatalogFailure[] {
  if (!Array.isArray(value)) return [];
  const failures: CatalogFailure[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim()
      || typeof entry.message !== 'string' || !entry.message.trim()) continue;
    const id = entry.id.trim();
    failures.push({
      id,
      name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim() : id,
      message: entry.message.trim(),
    });
  }
  return failures;
}

function catalogDiagnostics(failures: CatalogFailure[], modelCount: number): string | undefined {
  const unavailable = failures.map(failure => `${failure.name} (${failure.id}): ${failure.message}`).join('; ');
  if (modelCount === 0) {
    return unavailable
      ? `DeepSeek Harness model catalog is empty. Unavailable providers: ${unavailable}`
      : 'DeepSeek Harness model catalog returned no available models.';
  }
  return unavailable ? `DeepSeek Harness model catalog refreshed; unavailable providers: ${unavailable}` : undefined;
}

function flattenCatalog(value: unknown): { models: DshModel[]; failures: CatalogFailure[] } {
  if (!isRecord(value) || !Array.isArray(value.groups) || !Array.isArray(value.routableProviders)
    || !value.routableProviders.every(entry => typeof entry === 'string')) return malformedCatalog();
  const routable = new Set(value.routableProviders);
  const nativeDefault = isRecord(value.default) ? value.default : undefined;
  const models: DshModel[] = [];
  for (const group of value.groups as unknown[]) {
    if (!isRecord(group) || typeof group.id !== 'string' || !group.id.trim() || !Array.isArray(group.models)) return malformedCatalog();
    if (!routable.has(group.id)) continue;
    for (const entry of group.models as unknown[]) {
      if (!isRecord(entry) || typeof entry.id !== 'string' || !entry.id.trim() || typeof entry.name !== 'string') return malformedCatalog();
      const model: DshModel = { provider: group.id, model: entry.id, label: entry.name };
      if (nativeDefault?.provider === group.id && nativeDefault.model === entry.id) model.isDefault = true;
      if (entry.reasoning !== undefined) {
        if (!isRecord(entry.reasoning) || !Array.isArray(entry.reasoning.efforts)) return malformedCatalog();
        model.reasoning = [];
        for (const effort of entry.reasoning.efforts as unknown[]) {
          if (!isRecord(effort) || typeof effort.id !== 'string' || !effort.id.trim()) return malformedCatalog();
          model.reasoning.push(effort.id);
        }
        if (typeof entry.reasoning.defaultEffort === 'string' && model.reasoning.includes(entry.reasoning.defaultEffort)) {
          model.defaultReasoning = entry.reasoning.defaultEffort;
        }
      }
      models.push(model);
    }
  }
  return { models, failures: readCatalogFailures(value.failures) };
}

export function createDshWorkspaceServices(plugin: ProviderHost): DshWorkspaceServices {
  let activeConfiguration: string | undefined;
  const dshHost = new DshHost(async signal => {
    const openingConfiguration = configurationKey(plugin.settings);
    const connection = await createNativeDshConnection(plugin, signal);
    activeConfiguration = openingConfiguration;
    return { ...connection, async dispose() {
      try { await connection.dispose(); }
      finally { if (activeConfiguration === openingConfiguration) activeConfiguration = undefined; }
    } };
  }, 30000, () => {
    if (!getDshProviderSettings(plugin.settings).enabled) throw new Error('DeepSeek Harness is disabled.');
    if (activeConfiguration !== undefined && activeConfiguration !== configurationKey(plugin.settings)) {
      throw new Error('DeepSeek Harness configuration changed. Close its tabs and wait for the host to stop, or reload the plugin.');
    }
  });
  return {
    dshHost,
    cliResolver: new DshCliResolver(),
    tabWarmupPolicy: { resolveMode: () => 'none' },
    async refreshModelCatalog() {
      if (!getDshProviderSettings(plugin.settings).enabled) return { changed: false };
      const openingConfiguration = configurationKey(plugin.settings);
      const lease = await dshHost.acquire();
      try {
        if (activeConfiguration !== undefined && activeConfiguration !== openingConfiguration) {
          throw new Error('DeepSeek Harness configuration changed while its native host was active. Restart the host before refreshing models.');
        }
        await lease.ready();
        const catalog = await lease.client.call('session/modelCatalog', {});
        const { models, failures } = flattenCatalog(catalog);
        const diagnostics = catalogDiagnostics(failures, models.length);
        if (models.length === 0) {
          // An empty catalog is a native failure, never a reason to discard the last known models.
          return { changed: false, ...(diagnostics ? { diagnostics } : {}) };
        }
        let changed = false;
        await plugin.mutateSettings(settings => {
          const current = getDshProviderSettings(settings);
          if (!current.enabled || configurationKey(settings) !== openingConfiguration
            || JSON.stringify(current.models) === JSON.stringify(models)) return;
          updateDshProviderSettings(settings, { models });
          changed = true;
        });
        return {
          changed,
          ...(changed ? { persistedSettingsChanged: true } : {}),
          ...(diagnostics ? { diagnostics } : {}),
        };
      } finally {
        lease.release();
      }
    },
    dispose: () => dshHost.dispose(),
  };
}

export const dshWorkspaceRegistration: ProviderWorkspaceRegistration<DshWorkspaceServices> = {
  initialize: async ({ plugin }) => createDshWorkspaceServices(plugin),
};

export function getDshWorkspaceServices(): DshWorkspaceServices {
  return ProviderWorkspaceRegistry.requireServices('dsh') as DshWorkspaceServices;
}
