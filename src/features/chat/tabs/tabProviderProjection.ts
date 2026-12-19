import { getHiddenProviderCommandSet } from '../../../core/providers/commands/hiddenCommands';
import type { ProviderCommandDropdownConfig } from '../../../core/providers/commands/ProviderCommandCatalog';
import type { ProviderCommandEntry } from '../../../core/providers/commands/ProviderCommandEntry';
import {
  getProviderSettingsSnapshotWithModel,
  normalizeProviderModelSelection,
  resolveConversationModel,
} from '../../../core/providers/conversationModel';
import { getEnabledProviderForModel } from '../../../core/providers/modelRouting';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { ProviderSettingsCoordinator } from '../../../core/providers/ProviderSettingsCoordinator';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type {
  ProviderCapabilities,
  ProviderChatUIConfig,
  ProviderId,
  ProviderUIOption,
} from '../../../core/providers/types';
import { DEFAULT_CHAT_PROVIDER_ID } from '../../../core/providers/types';
import type { ClaudianPlusSettings, Conversation } from '../../../core/types';
import type { FeatureHost } from '../../FeatureHost';
import { isGptFamilyModelId } from '../utils/usageInfo';
import { getTabProviderId } from './providerResolution';
import type { TabData, TabProviderContext } from './types';

export type TabProviderSettings = Record<string, unknown> & {
  model: string;
  thinkingBudget: string;
  effortLevel: string;
  serviceTier: string;
  permissionMode: string;
  customContextLimits?: Record<string, number>;
};

export type ProviderCatalogInfo = {
  config: ProviderCommandDropdownConfig;
  getEntries: () => Promise<ProviderCommandEntry[]>;
} | null;

/**
 * Returns model options for a blank tab.
 * Uses provider registration metadata to determine which providers are
 * available and how they should appear in the mixed picker.
 */
export function getBlankTabModelOptions(
  settings: Record<string, unknown>,
): ProviderUIOption[] {
  return ProviderRegistry.getEnabledProviderIds(settings).flatMap((providerId) => {
    const uiConfig = ProviderRegistry.getChatUIConfig(providerId);
    const providerIcon = uiConfig.getProviderIcon?.() ?? undefined;
    const group = ProviderRegistry.getProviderDisplayName(providerId);

    return uiConfig.getModelOptions(settings)
      .map(model => ({ ...model, group, providerIcon }));
  });
}

/**
 * Resolves the draft model for a new blank tab by projecting provider-specific
 * saved settings. Without this, `plugin.settings.model` reflects only the
 * settings-provider's model, which may belong to a different provider.
 */
export function resolveBlankTabModel(
  plugin: FeatureHost,
  providerId?: ProviderId,
): string {
  const settings = plugin.settings as unknown as Record<string, unknown>;
  if (!providerId) {
    return settings.model as string;
  }

  const targetProviderId = ProviderRegistry.isEnabled(providerId, settings)
    ? providerId
    : ProviderRegistry.resolveSettingsProviderId(settings);
  const snapshot = ProviderSettingsCoordinator.getProviderSettingsSnapshot(settings, targetProviderId);
  return snapshot.model as string;
}

export function getTabCapabilities(
  tab: TabProviderContext,
  plugin: FeatureHost,
  conversation?: Conversation | null,
): ProviderCapabilities {
  const providerId = getTabProviderId(tab, plugin, conversation);
  if (tab.service?.providerId === providerId) {
    return tab.service.getCapabilities();
  }

  return ProviderRegistry.getCapabilities(providerId);
}

export function getTabChatUIConfig(
  tab: TabProviderContext,
  plugin: FeatureHost,
  conversation?: Conversation | null,
): ProviderChatUIConfig {
  return ProviderRegistry.getChatUIConfig(getTabProviderId(tab, plugin, conversation));
}

export function getTabSettingsSnapshot(
  tab: TabProviderContext,
  plugin: FeatureHost,
): TabProviderSettings {
  const providerId = getTabProviderId(tab, plugin);
  return getProviderSettingsSnapshotWithModel(
    plugin.settings,
    providerId,
    getTabSelectedModel(tab, plugin),
  );
}

export function getWritableTabSettingsSnapshot(
  tab: TabProviderContext,
  plugin: FeatureHost,
  settings: ClaudianPlusSettings = plugin.settings,
): TabProviderSettings {
  return getProviderSettingsSnapshotWithModel(
    settings,
    getTabProviderId(tab, plugin),
    getTabSelectedModel(tab, plugin),
  );
}

export function getTabConversation(
  tab: TabProviderContext,
  plugin: FeatureHost,
): Conversation | null {
  return tab.conversationId ? plugin.getConversationSync(tab.conversationId) : null;
}

export function getTabSelectedModel(
  tab: TabProviderContext,
  plugin: FeatureHost,
): string | null {
  const providerId = getTabProviderId(tab, plugin);
  if (tab.lifecycleState === 'blank') {
    return normalizeProviderModelSelection(providerId, plugin.settings, tab.draftModel)
      ?? tab.service?.getAuxiliaryModel?.()
      ?? tab.draftModel
      ?? null;
  }

  const conversation = getTabConversation(tab, plugin);
  if (conversation) {
    return resolveConversationModel(plugin.settings, providerId, conversation).model;
  }

  return tab.service?.getAuxiliaryModel?.() ?? null;
}

export function getTabPermissionMode(
  tab: TabProviderContext,
  plugin: FeatureHost,
): string {
  const permissionMode = getTabSettingsSnapshot(tab, plugin).permissionMode;
  return typeof permissionMode === 'string' && permissionMode
    ? permissionMode
    : 'normal';
}

export function getTabHiddenCommands(
  tab: TabProviderContext,
  plugin: FeatureHost,
  conversation?: Conversation | null,
): Set<string> {
  return getHiddenProviderCommandSet(
    plugin.settings,
    getTabProviderId(tab, plugin, conversation),
  );
}

function getRegistryProviderCatalogInfo(providerId: ProviderId): ProviderCatalogInfo {
  const catalog = ProviderWorkspaceRegistry.getCommandCatalog(providerId);
  if (!catalog) {
    return null;
  }

  return {
    config: catalog.getDropdownConfig(),
    getEntries: () => catalog.listDropdownEntries({ includeBuiltIns: false }),
  };
}

export function getProviderMcpManager(providerId: ProviderId) {
  return ProviderWorkspaceRegistry.getMcpServerManager(providerId);
}

export function syncSlashCommandDropdownForProvider(
  tab: TabData,
  plugin: FeatureHost,
  getProviderCatalogConfig?: () => ProviderCatalogInfo,
  conversation?: Conversation | null,
): void {
  const dropdown = tab.ui.slashCommandDropdown;
  if (!dropdown) {
    return;
  }

  const catalogInfo = getProviderCatalogConfig?.()
    ?? getRegistryProviderCatalogInfo(getTabProviderId(tab, plugin, conversation));

  if (catalogInfo) {
    dropdown.setProviderCatalog?.(catalogInfo.config, catalogInfo.getEntries);
  } else {
    dropdown.resetSdkSkillsCache();
  }

  dropdown.setHiddenCommands(getTabHiddenCommands(tab, plugin, conversation));
}

export async function updateTabProviderSettings(
  tab: TabProviderContext,
  plugin: FeatureHost,
  update: (settings: TabProviderSettings) => void,
): Promise<TabProviderSettings> {
  const providerId = getTabProviderId(tab, plugin);
  let snapshot!: TabProviderSettings;
  await plugin.mutateSettings((settings) => {
    snapshot = getWritableTabSettingsSnapshot(tab, plugin, settings);
    update(snapshot);
    ProviderSettingsCoordinator.commitProviderSettingsSnapshot(
      settings,
      providerId,
      snapshot,
    );
  });
  return snapshot;
}

export function refreshSessionConfigSummary(tab: TabData, plugin: FeatureHost): void {
  const popover = tab.ui.sessionConfigPopover;
  if (!popover) return;

  const mcpCount = tab.ui.mcpServerSelector?.getEnabledServers?.().size ?? 0;
  const externalCount = tab.ui.externalContextSelector?.getExternalContexts?.().length ?? 0;

  const settings = getTabSettingsSnapshot(tab, plugin);
  const uiConfig = getTabChatUIConfig(tab, plugin);
  const serviceTierToggle = uiConfig.getServiceTierToggle?.(settings) ?? null;
  const fastTierActive = Boolean(
    serviceTierToggle && settings.serviceTier === serviceTierToggle.activeValue,
  );

  const activeCount = mcpCount + externalCount + (fastTierActive ? 1 : 0);
  popover.updateSummary(activeCount, activeCount > 0);
  popover.syncRowVisibility();
}

export function syncInputPlanModeClass(tab: TabData, plugin: FeatureHost): void {
  const capabilities = getTabCapabilities(tab, plugin);
  const permissionMode = getTabPermissionMode(tab, plugin);
  tab.dom.inputWrapper.toggleClass(
    'claudian-plus-input-plan-mode',
    permissionMode === 'plan' && capabilities.supportsPlanMode,
  );
}

export function refreshTabProviderUI(tab: TabData, plugin: FeatureHost): void {
  tab.ui.modelSelector?.updateDisplay();
  tab.ui.modelSelector?.renderOptions();
  tab.ui.modeSelector?.updateDisplay();
  tab.ui.modeSelector?.renderOptions();
  tab.ui.thinkingBudgetSelector?.updateDisplay();
  tab.ui.permissionToggle?.updateDisplay();
  tab.ui.serviceTierToggle?.updateDisplay();
  syncInputPlanModeClass(tab, plugin);
  refreshSessionConfigSummary(tab, plugin);
}

/** Refreshes the shared provider selectors on a tab's toolbar. */
export function refreshTabProviderSelectors(tab: TabData, plugin: FeatureHost): void {
  refreshTabProviderUI(tab, plugin);
}

/**
 * The capacity selector is offered for every provider, except the GPT family:
 * those windows are provider-owned and not user-tunable here.
 */
export function syncContextMeterSelectability(tab: TabData, plugin: FeatureHost): void {
  const model = getTabSelectedModel(tab, plugin);
  tab.ui.contextUsageMeter?.setSelectable(!isGptFamilyModelId(model));
}

/**
 * Hides or disables UI elements that the active provider does not support.
 * Called after toolbar initialization and on provider switches.
 */
export function applyProviderUIGating(tab: TabData, plugin: FeatureHost): void {
  const capabilities = getTabCapabilities(tab, plugin);
  const uiConfig = getTabChatUIConfig(tab, plugin);
  const mcpManager = capabilities.supportsMcpTools
    ? getProviderMcpManager(capabilities.providerId)
    : null;
  const hasPermissionToggle = Boolean(uiConfig.getPermissionModeToggle?.());

  if (!capabilities.supportsMcpTools) {
    tab.ui.mcpServerSelector?.clearEnabled();
  }
  tab.ui.mcpServerSelector?.setVisible(capabilities.supportsMcpTools);
  tab.ui.permissionToggle?.setVisible(hasPermissionToggle);
  tab.ui.fileContextManager?.setMcpManager(mcpManager);

  tab.ui.fileContextManager?.setAgentService(
    ProviderWorkspaceRegistry.getAgentMentionProvider(capabilities.providerId),
  );

  tab.ui.imageContextManager?.setEnabled(capabilities.supportsImageAttachments);
  syncContextMeterSelectability(tab, plugin);
  tab.ui.contextUsageMeter?.update(tab.state.usage);
  refreshSessionConfigSummary(tab, plugin);
}

export function refreshTabWorkspaceServices(tab: TabData, plugin: FeatureHost): void {
  const providerId = getTabProviderId(tab, plugin);
  tab.ui.mcpServerSelector?.setMcpManager(getProviderMcpManager(providerId));
  syncSlashCommandDropdownForProvider(tab, plugin);
  applyProviderUIGating(tab, plugin);
}

export function syncTabProviderServices(
  tab: TabData,
  plugin: FeatureHost,
): void {
  tab.services.instructionRefineService?.cancel();
  tab.services.instructionRefineService?.resetConversation();
  tab.services.instructionRefineService = ProviderRegistry.createInstructionRefineService(
    plugin.providerHost,
    tab.providerId,
  );
  tab.services.subagentManager.setTaskResultInterpreter?.(
    ProviderRegistry.getTaskResultInterpreter(tab.providerId)
  );
}

export function ensureTitleGenerationService(tab: TabData, plugin: FeatureHost): void {
  if (!tab.services.titleGenerationService) {
    tab.services.titleGenerationService = ProviderRegistry.createTitleGenerationService(
      plugin.providerHost,
    );
  }
}

export function cleanupTabRuntime(tab: TabData): void {
  tab.runtimeSupervisor.cleanup();
  tab.service = null;
  tab.serviceInitialized = false;
}

/**
 * Called when provider availability changes. If a blank tab targets a provider
 * that is now disabled, it falls back to the first enabled provider's default
 * blank-tab model. Refreshes model selector options for all blank tabs.
 */
export function onProviderAvailabilityChanged(tab: TabData, plugin: FeatureHost): void {
  if (tab.lifecycleState !== 'blank') return;

  const settingsSnapshot = plugin.settings as unknown as Record<string, unknown>;
  const enabledProviderIds = ProviderRegistry.getEnabledProviderIds(settingsSnapshot);
  let nextProviderId = tab.providerId;

  if (tab.draftModel) {
    const draftProvider = getEnabledProviderForModel(tab.draftModel, settingsSnapshot);
    const draftProviderOwnsModel = ProviderRegistry
      .getChatUIConfig(draftProvider)
      .ownsModel(tab.draftModel, settingsSnapshot);
    if (!enabledProviderIds.includes(draftProvider) || !draftProviderOwnsModel) {
      const fallbackProviderId = enabledProviderIds[0] ?? DEFAULT_CHAT_PROVIDER_ID;
      const fallbackModels = ProviderRegistry.getChatUIConfig(fallbackProviderId)
        .getModelOptions(settingsSnapshot);
      tab.draftModel = fallbackModels[0]?.value ?? tab.draftModel;
      nextProviderId = fallbackProviderId;
    } else {
      nextProviderId = draftProvider;
    }
  }

  tab.providerId = nextProviderId;

  // Clean up stale service if provider changed
  if (
    tab.service
    && tab.service.providerId !== nextProviderId
  ) {
    cleanupTabRuntime(tab);
  }

  syncTabProviderServices(tab, plugin);
  tab.ui.slashCommandDropdown?.setHiddenCommands(getTabHiddenCommands(tab, plugin));
  tab.ui.slashCommandDropdown?.resetSdkSkillsCache();
  refreshTabProviderUI(tab, plugin);
  applyProviderUIGating(tab, plugin);
}
