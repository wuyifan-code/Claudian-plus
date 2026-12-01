import type { ProviderHost } from '@/core/providers/ProviderHost';
import { AntigravityModelCatalogCoordinator } from '@/providers/antigravity/runtime/AntigravityModelCatalogCoordinator';
import type { AntigravityModelDiscoveryServiceLike } from '@/providers/antigravity/runtime/AntigravityModelDiscoveryService';
import { getAntigravityProviderSettings } from '@/providers/antigravity/settings';

function createPlugin(antigravityOverrides: Record<string, unknown> = {}): ProviderHost & {
  settings: Record<string, unknown>;
} {
  const settings: Record<string, unknown> = {
    model: 'antigravity/gemini-4-argon',
    providerConfigs: {
      antigravity: {
        enabled: true,
        discoveredModels: [],
        visibleModels: null,
        catalogFingerprint: '',
        catalogTimestamp: 0,
        ...antigravityOverrides,
      },
    },
  };

  return {
    app: { vault: { adapter: { basePath: 'D:\\Vault' } } },
    settings,
    getResolvedProviderCliPath: jest.fn().mockResolvedValue('C:\\agy\\agy.EXE'),
    mutateSettingsConditionally: jest.fn(async (mutator: (s: Record<string, unknown>) => boolean) => {
      return mutator(settings);
    }),
  } as unknown as ProviderHost & { settings: Record<string, unknown> };
}

describe('AntigravityModelCatalogCoordinator', () => {
  it('refreshes missing catalog, persists discoveredModels + fingerprint, and keeps visibleModels automatic', async () => {
    const plugin = createPlugin();
    const discovery: AntigravityModelDiscoveryServiceLike = {
      discoverModels: jest.fn().mockResolvedValue({
        kind: 'completed',
        models: [
          { rawId: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
          { rawId: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
        ],
      }),
    };
    const coordinator = new AntigravityModelCatalogCoordinator(plugin, discovery);

    const refreshResult = await coordinator.refreshModelCatalog();

    expect(refreshResult).toEqual({ changed: true });
    const stored = getAntigravityProviderSettings(plugin.settings);
    expect(stored.discoveredModels).toHaveLength(2);
    expect(stored.visibleModels).toBeNull();
    expect(stored.catalogFingerprint).toMatch(/^1:/);
    expect(stored.catalogTimestamp).toBeGreaterThan(0);
  });

  it('returns cached catalog when fresh and triggers background refresh only when stale', async () => {
    const cachedModels = [
      { rawId: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
    ];
    const plugin = createPlugin({
      discoveredModels: cachedModels,
      catalogTimestamp: Date.now() - 10 * 60 * 1000,
      catalogFingerprint: '1:stale',
    });
    const discovery: AntigravityModelDiscoveryServiceLike = {
      discoverModels: jest.fn().mockResolvedValue({
        kind: 'completed',
        models: [
          ...cachedModels,
          { rawId: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
        ],
      }),
    };
    const coordinator = new AntigravityModelCatalogCoordinator(plugin, discovery);

    const ensured = await coordinator.ensureFresh('picker-open');
    expect(ensured.kind).toBe('completed');
    expect(ensured.models).toEqual(cachedModels);
    expect(ensured.backgroundRefresh).toBeDefined();

    const bg = await ensured.backgroundRefresh;
    expect(bg?.refreshed).toBe(true);
    expect(getAntigravityProviderSettings(plugin.settings).discoveredModels).toHaveLength(2);

    // Next check within TTL and matching fingerprint is fresh with no additional discovery call.
    const second = await coordinator.ensureFresh('picker-open');
    expect(second.backgroundRefresh).toBeUndefined();
    expect(discovery.discoverModels).toHaveBeenCalledTimes(1);
  });

  it('preserves cached models and surfaces diagnostics when discovery fails', async () => {
    const cachedModels = [
      { rawId: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
    ];
    const plugin = createPlugin({
      discoveredModels: cachedModels,
      catalogTimestamp: 1,
      catalogFingerprint: '1:old',
    });
    const discovery: AntigravityModelDiscoveryServiceLike = {
      discoverModels: jest.fn().mockResolvedValue({
        kind: 'completed',
        models: [],
        diagnostics: 'agy timed out',
      }),
    };
    const coordinator = new AntigravityModelCatalogCoordinator(plugin, discovery);

    const result = await coordinator.refreshModelCatalog();
    expect(result).toEqual({ changed: false, diagnostics: 'agy timed out' });
    expect(getAntigravityProviderSettings(plugin.settings).discoveredModels).toEqual(cachedModels);
    expect(coordinator.getState()).toBe('failed');
  });

  it('skips discovery when Antigravity is disabled or coordinator is disposed', async () => {
    const plugin = createPlugin({ enabled: false });
    const discovery: AntigravityModelDiscoveryServiceLike = {
      discoverModels: jest.fn(),
    };
    const coordinator = new AntigravityModelCatalogCoordinator(plugin, discovery);

    const ensured = await coordinator.ensureFresh('layout-ready');
    expect(ensured.kind).toBe('skipped');
    expect(discovery.discoverModels).not.toHaveBeenCalled();

    coordinator.dispose();
    const afterDispose = await coordinator.refresh();
    expect(afterDispose.kind).toBe('skipped');
  });
});
