import * as childProcess from 'node:child_process';

import type { ProviderHost } from '@/core/providers/ProviderHost';
import { ProviderWorkspaceRegistry } from '@/core/providers/ProviderWorkspaceRegistry';
import {
  antigravityWorkspaceRegistration,
  createAntigravityWorkspaceServices,
  maybeGetAntigravityWorkspaceServices,
} from '@/providers/antigravity/app/AntigravityWorkspaceServices';
import { antigravityProviderRegistration } from '@/providers/antigravity/registration';
import { AntigravityCliResolver } from '@/providers/antigravity/runtime/AntigravityCliResolver';
import { antigravitySettingsTabRenderer } from '@/providers/antigravity/ui/AntigravitySettingsTab';

jest.mock('node:child_process', () => ({
  spawn: jest.fn(),
  spawnSync: jest.fn(),
  exec: jest.fn(),
  execSync: jest.fn(),
  execFile: jest.fn(),
  execFileSync: jest.fn(),
}));

const spawnSpies = [
  childProcess.spawn,
  childProcess.spawnSync,
  childProcess.exec,
  childProcess.execSync,
  childProcess.execFile,
  childProcess.execFileSync,
] as unknown as jest.Mock[];

function createMockPlugin(enabled = false): ProviderHost & {
  fireLayoutReady: () => void;
} {
  let layoutReadyCb: (() => void) | null = null;
  return {
    app: {
      vault: { adapter: { basePath: 'D:\\Vault' } },
      workspace: {
        onLayoutReady: jest.fn((cb: () => void) => {
          layoutReadyCb = cb;
        }),
      },
    },
    settings: {
      providerConfigs: {
        antigravity: {
          enabled,
          discoveredModels: [],
        },
      },
    },
    getResolvedProviderCliPath: jest.fn().mockResolvedValue(null),
    mutateSettingsConditionally: jest.fn(async () => false),
    fireLayoutReady: () => layoutReadyCb?.(),
  } as unknown as ProviderHost & { fireLayoutReady: () => void };
}

describe('AntigravityWorkspaceServices', () => {
  afterEach(() => {
    ProviderWorkspaceRegistry.clear();
    jest.clearAllMocks();
  });

  it('initializes CLI resolver and model catalog services when plugin is provided', async () => {
    const plugin = createMockPlugin(false);
    const services = await createAntigravityWorkspaceServices(plugin);

    expect(services.cliResolver).toBeInstanceOf(AntigravityCliResolver);
    expect(services.modelCatalogCoordinator).toBeDefined();
    expect(services.refreshModelCatalog).toEqual(expect.any(Function));
    expect(services.dispose).toEqual(expect.any(Function));
    expect(antigravityProviderRegistration.workspace.settingsTabRenderer).toBe(antigravitySettingsTabRenderer);
  });

  it('omits the workspace services the provider cannot honestly serve', async () => {
    const services = await createAntigravityWorkspaceServices(createMockPlugin());

    for (const unsupported of [
      'agentMentionProvider',
      'commandCatalog',
      'mcpServerManager',
      'prepareSettings',
      'refreshAgentMentions',
      'runtimeCommandLoader',
      'tabWarmupPolicy',
    ]) {
      expect(unsupported in services).toBe(false);
    }
  });

  it('reports capability-backed entries cleanly through the workspace registry', async () => {
    ProviderWorkspaceRegistry.register('antigravity', antigravityProviderRegistration.workspace);
    ProviderWorkspaceRegistry.setServices(
      'antigravity',
      await createAntigravityWorkspaceServices(createMockPlugin()),
    );

    expect(ProviderWorkspaceRegistry.getCliResolver('antigravity')).toBeInstanceOf(AntigravityCliResolver);
    expect(ProviderWorkspaceRegistry.getSettingsTabRenderer('antigravity')).toBe(antigravitySettingsTabRenderer);
    expect(ProviderWorkspaceRegistry.getCommandCatalog('antigravity')).toBeNull();
    expect(ProviderWorkspaceRegistry.getAgentMentionProvider('antigravity')).toBeNull();
    expect(ProviderWorkspaceRegistry.getRuntimeCommandLoader('antigravity')).toBeNull();
    expect(ProviderWorkspaceRegistry.getMcpServerManager('antigravity')).toBeNull();
    expect(ProviderWorkspaceRegistry.getTabWarmupPolicy('antigravity')).toBeNull();
  });

  it('returns null until the workspace services are initialized', async () => {
    expect(maybeGetAntigravityWorkspaceServices()).toBeNull();

    const services = await createAntigravityWorkspaceServices(createMockPlugin());
    ProviderWorkspaceRegistry.setServices('antigravity', services);

    expect(maybeGetAntigravityWorkspaceServices()).toBe(services);
  });

  it('registers a workspace entry point that builds services with or without full host metadata', async () => {
    const minimalServices = await antigravityWorkspaceRegistration.initialize({} as never);
    expect(minimalServices.cliResolver).toBeInstanceOf(AntigravityCliResolver);

    const plugin = createMockPlugin(true);
    const fullServices = await antigravityWorkspaceRegistration.initialize({ plugin } as never);
    expect(fullServices.refreshModelCatalog).toEqual(expect.any(Function));
    expect(plugin.app.workspace.onLayoutReady).toHaveBeenCalledTimes(1);
    fullServices.dispose?.();
  });

  it('never launches the CLI while initializing its services', async () => {
    await createAntigravityWorkspaceServices(createMockPlugin(true));

    for (const spawnSpy of spawnSpies) {
      expect(spawnSpy).not.toHaveBeenCalled();
    }
  });
});
