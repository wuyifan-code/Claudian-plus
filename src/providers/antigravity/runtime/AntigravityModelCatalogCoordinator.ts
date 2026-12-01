import { createHash } from 'node:crypto';

import { StartupProfiler } from '../../../core/performance/StartupProfiler';
import { getRuntimeEnvironmentText } from '../../../core/providers/providerEnvironment';
import type { ProviderHost } from '../../../core/providers/ProviderHost';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { ProviderSettingsCoordinator } from '../../../core/providers/ProviderSettingsCoordinator';
import type {
  ProviderCliResolver,
  ProviderModelCatalogRefreshResult,
} from '../../../core/providers/types';
import { antigravitySettingsReconciler } from '../env/AntigravitySettingsReconciler';
import type { AntigravityDiscoveredModel } from '../models';
import {
  getAntigravityProviderSettings,
  normalizeAntigravityVisibleModels,
  updateAntigravityProviderSettings,
} from '../settings';
import { ANTIGRAVITY_PROVIDER_ID } from './AntigravityLaunchSpec';
import type { AntigravityModelDiscoveryServiceLike } from './AntigravityModelDiscoveryService';

export type AntigravityCatalogState = 'idle' | 'refreshing' | 'ready' | 'failed';

export interface AntigravityCatalogResult {
  kind: 'completed' | 'skipped';
  models: AntigravityDiscoveredModel[];
  refreshed: boolean;
  diagnostics?: string;
}

export interface AntigravityCatalogEnsureResult extends AntigravityCatalogResult {
  backgroundRefresh?: Promise<AntigravityCatalogResult>;
}

const CATALOG_TTL_MS = 5 * 60 * 1000;
const CATALOG_FINGERPRINT_VERSION = '1';

function sameJsonValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Computes a deterministic fingerprint over resolved `agy` CLI command and
 * runtime environment text so CLI path/env changes invalidate stale catalogs.
 */
export async function computeAntigravityCatalogFingerprint(
  plugin: ProviderHost,
  cliResolver?: ProviderCliResolver,
): Promise<string> {
  const settings = plugin.settings as Record<string, unknown>;
  const resolvedCliCommand = (cliResolver
    ? await Promise.resolve(cliResolver.resolveFromSettings(settings))
    : null)
    ?? (await plugin.getResolvedProviderCliPath(ANTIGRAVITY_PROVIDER_ID));
  const envText = getRuntimeEnvironmentText(settings, ANTIGRAVITY_PROVIDER_ID);

  return `${CATALOG_FINGERPRINT_VERSION}:${createHash('sha256')
    .update(JSON.stringify([CATALOG_FINGERPRINT_VERSION, resolvedCliCommand ?? '', envText]))
    .digest('hex')}`;
}

/**
 * Stale-while-revalidate coordinator for the Antigravity CLI model catalog.
 *
 * Never spawns `agy` synchronously during workspace initialization; callers use
 * `ensureFresh` after layout ready / settings edits or `refreshModelCatalog` for
 * explicit user-triggered discovery.
 */
export class AntigravityModelCatalogCoordinator {
  private state: AntigravityCatalogState = 'idle';
  private inFlightRefresh: Promise<AntigravityCatalogResult> | null = null;
  private abortController: AbortController | null = null;
  private disposed = false;

  constructor(
    private readonly plugin: ProviderHost,
    private readonly discovery: AntigravityModelDiscoveryServiceLike,
    private readonly cliResolver?: ProviderCliResolver,
  ) {}

  getCachedCatalog(): AntigravityDiscoveredModel[] {
    return getAntigravityProviderSettings(this.plugin.settings).discoveredModels;
  }

  getState(): AntigravityCatalogState {
    return this.state;
  }

  async getStatus(): Promise<'missing' | 'stale' | 'fresh'> {
    const settings = getAntigravityProviderSettings(this.plugin.settings);
    if (settings.discoveredModels.length === 0 || !settings.catalogFingerprint) {
      return 'missing';
    }

    const currentFingerprint = await computeAntigravityCatalogFingerprint(this.plugin, this.cliResolver);
    if (currentFingerprint !== settings.catalogFingerprint) {
      return 'stale';
    }

    const ageMs = Date.now() - settings.catalogTimestamp;
    return ageMs > CATALOG_TTL_MS ? 'stale' : 'fresh';
  }

  async ensureFresh(
    _reason: string,
    options: { force?: boolean } = {},
  ): Promise<AntigravityCatalogEnsureResult> {
    if (this.disposed) {
      return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
    }

    const settings = getAntigravityProviderSettings(this.plugin.settings);
    if (!settings.enabled) {
      return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
    }

    if (options.force) {
      const result = await this.refresh();
      return { ...result, backgroundRefresh: undefined };
    }

    let status: 'missing' | 'stale' | 'fresh';
    try {
      status = await this.getStatus();
    } catch {
      status = this.getCachedCatalog().length > 0 ? 'stale' : 'missing';
    }

    if (status === 'fresh') {
      return { kind: 'completed', models: this.getCachedCatalog(), refreshed: false };
    }

    if (status === 'missing') {
      const result = await this.refresh();
      return { ...result, backgroundRefresh: undefined };
    }

    const backgroundRefresh = this.refresh();
    return {
      kind: 'completed',
      models: this.getCachedCatalog(),
      refreshed: false,
      backgroundRefresh,
    };
  }

  async refresh(): Promise<AntigravityCatalogResult> {
    if (this.disposed) {
      return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
    }
    if (this.inFlightRefresh) {
      return this.inFlightRefresh;
    }

    this.inFlightRefresh = this.runRefresh();
    try {
      return await this.inFlightRefresh;
    } finally {
      this.inFlightRefresh = null;
    }
  }

  async refreshModelCatalog(): Promise<ProviderModelCatalogRefreshResult> {
    const result = await this.refresh();
    const changed = result.kind === 'completed' && result.refreshed;
    if (result.kind === 'skipped') {
      return { changed };
    }
    if (result.diagnostics) {
      return { changed: false, diagnostics: result.diagnostics };
    }
    if (result.models.length === 0) {
      return { changed: false, diagnostics: 'Antigravity CLI returned no visible models.' };
    }
    return { changed };
  }

  cancel(): void {
    this.abortController?.abort();
  }

  dispose(): void {
    this.disposed = true;
    this.cancel();
  }

  private async runRefresh(): Promise<AntigravityCatalogResult> {
    this.abortController?.abort();
    const abortController = new AbortController();
    this.abortController = abortController;
    this.state = 'refreshing';

    const span = StartupProfiler.start('antigravity-model-discovery');
    try {
      let catalogFingerprint: string | null = null;
      let fingerprintError: unknown;
      try {
        catalogFingerprint = await computeAntigravityCatalogFingerprint(this.plugin, this.cliResolver);
      } catch (error) {
        fingerprintError = error;
      }

      if (this.disposed) {
        this.state = 'idle';
        return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
      }

      const discoveryResult = await this.discovery.discoverModels(abortController.signal);
      if (this.disposed) {
        this.state = 'idle';
        return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
      }

      if (discoveryResult.kind === 'skipped') {
        const cached = this.getCachedCatalog();
        this.state = cached.length > 0 ? 'ready' : 'idle';
        return { kind: 'skipped', models: cached, refreshed: false };
      }

      if (discoveryResult.diagnostics || discoveryResult.models.length === 0) {
        this.state = 'failed';
        return {
          kind: 'completed',
          models: this.getCachedCatalog(),
          refreshed: false,
          diagnostics: discoveryResult.diagnostics ?? 'Antigravity CLI returned no models.',
        };
      }

      if (!catalogFingerprint) {
        throw fingerprintError instanceof Error
          ? fingerprintError
          : new Error('Antigravity catalog fingerprint resolution failed.');
      }

      const persisted = await this.persistCatalog(discoveryResult.models, catalogFingerprint);
      if (this.disposed) {
        this.state = 'idle';
        return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
      }

      this.state = 'ready';
      return {
        kind: 'completed',
        models: discoveryResult.models,
        refreshed: persisted.changed,
      };
    } catch (error) {
      if (this.disposed) {
        this.state = 'idle';
        return { kind: 'skipped', models: this.getCachedCatalog(), refreshed: false };
      }
      this.state = 'failed';
      return {
        kind: 'completed',
        models: this.getCachedCatalog(),
        refreshed: false,
        diagnostics: error instanceof Error ? error.message : 'Antigravity model discovery failed.',
      };
    } finally {
      StartupProfiler.finish(span);
      if (this.abortController === abortController) {
        this.abortController = null;
      }
    }
  }

  private async persistCatalog(
    models: AntigravityDiscoveredModel[],
    fingerprint: string,
  ): Promise<{ changed: boolean }> {
    const timestamp = Date.now();
    let changed = false;

    const persistFn = typeof this.plugin.mutateSettingsConditionally === 'function'
      ? this.plugin.mutateSettingsConditionally.bind(this.plugin)
      : async (mutator: (settings: Record<string, unknown>) => boolean) => {
        if (typeof this.plugin.mutateSettings === 'function') {
          await this.plugin.mutateSettings((settings) => {
            mutator(settings);
          });
          return true;
        }
        return mutator(this.plugin.settings);
      };

    await persistFn((settings) => {
      if (this.disposed) {
        return false;
      }
      const current = getAntigravityProviderSettings(settings);
      const visibleModels = normalizeAntigravityVisibleModels(current.visibleModels, models);
      const catalogChanged = !sameJsonValue(current.discoveredModels, models);
      const visibilityChanged = !sameJsonValue(current.visibleModels, visibleModels);
      const fingerprintChanged = current.catalogFingerprint !== fingerprint;
      const timestampChanged = current.catalogTimestamp !== timestamp;

      if (catalogChanged || visibilityChanged || fingerprintChanged || timestampChanged) {
        updateAntigravityProviderSettings(settings, {
          discoveredModels: models,
          visibleModels,
          catalogFingerprint: fingerprint,
          catalogTimestamp: timestamp,
        });
      }

      const antigravityChanged = antigravitySettingsReconciler.normalizeModelVariantSettings(settings);
      const globalChanged = ProviderRegistry.getRegisteredProviderIds().length > 0
        ? ProviderSettingsCoordinator.normalizeAllModelVariants(settings)
        : false;
      const selectionChanged = antigravityChanged || globalChanged;
      const selectorStateChanged = visibilityChanged || selectionChanged;
      const shouldPersist = catalogChanged
        || selectorStateChanged
        || fingerprintChanged
        || timestampChanged;

      changed = catalogChanged || selectorStateChanged;
      return shouldPersist;
    });

    return { changed };
  }
}
