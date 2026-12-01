import type { ProviderHost } from '../../../core/providers/ProviderHost';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type {
  ProviderCliResolver,
  ProviderWorkspaceRegistration,
  ProviderWorkspaceServices,
} from '../../../core/providers/types';
import { AntigravityCliResolver } from '../runtime/AntigravityCliResolver';
import { ANTIGRAVITY_PROVIDER_ID } from '../runtime/AntigravityLaunchSpec';
import { AntigravityModelCatalogCoordinator } from '../runtime/AntigravityModelCatalogCoordinator';
import { AntigravityModelDiscoveryService } from '../runtime/AntigravityModelDiscoveryService';
import { getAntigravityProviderSettings } from '../settings';
import { antigravitySettingsTabRenderer } from '../ui/AntigravitySettingsTab';

export interface AntigravityWorkspaceServices extends ProviderWorkspaceServices {
  cliResolver: ProviderCliResolver;
  modelCatalogCoordinator?: AntigravityModelCatalogCoordinator;
}

/**
 * Builds Antigravity workspace services: CLI resolver, settings tab renderer,
 * and (when a full `ProviderHost` is supplied) CLI model discovery catalog
 * coordination. Never spawns `agy` synchronously during initialization.
 */
export async function createAntigravityWorkspaceServices(
  plugin?: ProviderHost,
): Promise<AntigravityWorkspaceServices> {
  const cliResolver = new AntigravityCliResolver();

  if (!plugin || !plugin.settings) {
    return {
      cliResolver,
      settingsTabRenderer: antigravitySettingsTabRenderer,
    };
  }

  const modelDiscovery = new AntigravityModelDiscoveryService(plugin, { cliResolver });
  const modelCatalogCoordinator = new AntigravityModelCatalogCoordinator(
    plugin,
    modelDiscovery,
    cliResolver,
  );

  let layoutTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  if (getAntigravityProviderSettings(plugin.settings).enabled) {
    plugin.app?.workspace?.onLayoutReady?.(() => {
      // Yield a macrotask so Obsidian finishes settling layout and workspace leaves first.
      layoutTimer = globalThis.setTimeout(() => {
        layoutTimer = null;
        void modelCatalogCoordinator.ensureFresh('layout-ready');
      }, 0);
    });
  }

  return {
    cliResolver,
    modelCatalogCoordinator,
    settingsTabRenderer: antigravitySettingsTabRenderer,
    refreshModelCatalog: async () => modelCatalogCoordinator.refreshModelCatalog(),
    dispose: () => {
      if (layoutTimer !== null) {
        globalThis.clearTimeout(layoutTimer);
        layoutTimer = null;
      }
      modelCatalogCoordinator.dispose();
    },
  };
}

export const antigravityWorkspaceRegistration: ProviderWorkspaceRegistration<AntigravityWorkspaceServices> = {
  initialize: async ({ plugin }) => createAntigravityWorkspaceServices(plugin),
};

export function maybeGetAntigravityWorkspaceServices(): AntigravityWorkspaceServices | null {
  return ProviderWorkspaceRegistry.getServices(ANTIGRAVITY_PROVIDER_ID) as AntigravityWorkspaceServices | null;
}
