import type { Component } from 'obsidian';
import { TFile, TFolder } from 'obsidian';

import { ActiveContextObserver } from '../../../core/context/ActiveContextObserver';
import type { ProviderCommandDropdownConfig } from '../../../core/providers/commands/ProviderCommandCatalog';
import type { ProviderCommandEntry } from '../../../core/providers/commands/ProviderCommandEntry';
import {
  getProviderSettingsSnapshotWithModel,
  normalizeProviderModelSelection,
  resolveConversationModel,
} from '../../../core/providers/conversationModel';
import { getEnabledProviderForModel, getProviderForModel } from '../../../core/providers/modelRouting';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { ProviderSettingsCoordinator } from '../../../core/providers/ProviderSettingsCoordinator';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type {
  ProviderChatUIConfig,
  ProviderId,
} from '../../../core/providers/types';
import type { ChatRuntime } from '../../../core/runtime/ChatRuntime';
import type { AutoTurnResult } from '../../../core/runtime/types';
import { TOOL_AGENT_OUTPUT } from '../../../core/tools/toolNames';
import type { ChatMessage, Conversation, StreamChunk } from '../../../core/types';
import type { SandboxMode } from '../../../core/types/settings';
import { t } from '../../../i18n/i18n';
import { SlashCommandDropdown } from '../../../shared/components/SlashCommandDropdown';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { confirm } from '../../../shared/modals/ConfirmModal';
import { buildCanvasActionPrompt, type CanvasContextAction, type CanvasSelectionContext } from '../../../utils/canvas';
import { getEnhancedPath } from '../../../utils/env';
import { getVaultPath } from '../../../utils/path';
import type { FeatureHost } from '../../FeatureHost';
import { CanvasNeighborsModal } from '../CanvasNeighborsModal';
import type { VaultContextReference } from '../composer/types';
import { updateAmbientIndicator } from '../controllers/ambientIndicator';
import { BrowserSelectionController } from '../controllers/BrowserSelectionController';
import { CanvasSelectionController } from '../controllers/CanvasSelectionController';
import { ConversationController } from '../controllers/ConversationController';
import { InputController } from '../controllers/InputController';
import { NavigationController } from '../controllers/NavigationController';
import { SelectionController } from '../controllers/SelectionController';
import { StreamController } from '../controllers/StreamController';
import { MessageRenderer } from '../rendering/MessageRenderer';
import { cleanupThinkingBlock } from '../rendering/ThinkingBlockRenderer';
import { buildUiContinuationPrompt } from '../rendering/ui/followUp';
import { UiStatePersistenceController } from '../rendering/ui/uiStatePersistence';
import { findRewindContext } from '../rewind';
import { BangBashService } from '../services/BangBashService';
import { SubagentManager } from '../services/SubagentManager';
import { ChatState } from '../state/ChatState';
import { BangBashModeManager as BangBashModeManagerClass } from '../ui/BangBashModeManager';
import { ComposerContextTray } from '../ui/ComposerContextTray';
import { FileContextManager } from '../ui/FileContext';
import { ImageContextManager } from '../ui/ImageContext';
import { createInputToolbar } from '../ui/InputToolbar';
import { InstructionModeManager as InstructionModeManagerClass } from '../ui/InstructionModeManager';
import { StatusPanel } from '../ui/StatusPanel';
import { autoResizeTextarea } from '../ui/textareaResize';
import { TurnNavigator } from '../ui/TurnNavigator';
import { isContextWindowPinned, recalculateUsageForModel } from '../utils/usageInfo';
import { getTabProviderId } from './providerResolution';
import { sendTabInputMessageFromExplicitEnterShortcut, wireTabInputEvents } from './tabInputEvents';
import {
  applyProviderUIGating,
  cleanupTabRuntime,
  ensureTitleGenerationService,
  getBlankTabModelOptions,
  getProviderMcpManager,
  getTabCapabilities,
  getTabChatUIConfig,
  getTabHiddenCommands,
  getTabPermissionMode,
  getTabSelectedModel,
  getTabSettingsSnapshot,
  getWritableTabSettingsSnapshot,
  onProviderAvailabilityChanged,
  type ProviderCatalogInfo,
  refreshSessionConfigSummary,
  refreshTabProviderSelectors,
  refreshTabProviderUI,
  refreshTabWorkspaceServices,
  resolveBlankTabModel,
  syncContextMeterSelectability,
  syncInputPlanModeClass,
  syncSlashCommandDropdownForProvider,
  syncTabProviderServices,
  type TabProviderSettings,
  updateTabProviderSettings,
} from './tabProviderProjection';
import { TabSession } from './TabSession';
import type { TabData, TabDOMElements, TabId, TabManagerViewHost } from './types';
import { generateTabId } from './types';

function getSharedSelectionFocusScopeEls(component: Component): HTMLElement[] {
  const host = component as Partial<TabManagerViewHost>;
  return host.getSharedSelectionFocusScopeEls?.() ?? [];
}

export {
  getBlankTabModelOptions,
  getTabProviderId,
  onProviderAvailabilityChanged,
  refreshTabProviderSelectors,
  refreshTabWorkspaceServices,
  sendTabInputMessageFromExplicitEnterShortcut,
  wireTabInputEvents,
};

export interface TabCreateOptions {
  plugin: FeatureHost;

  containerEl: HTMLElement;
  conversation?: Conversation;
  tabId?: TabId;
  /** Restored draft model for blank tabs. */
  draftModel?: string | null;
  /** Provider to inherit for blank tabs (e.g. from the active tab). */
  defaultProviderId?: ProviderId;
  onStreamingChanged?: (isStreaming: boolean) => void;
  onTitleChanged?: (title: string) => void;
  onAttentionChanged?: (needsAttention: boolean) => void;
  onConversationIdChanged?: (conversationId: string | null) => void;
}

async function restorePrePlanPermissionMode(tab: TabData, plugin: FeatureHost): Promise<void> {
  if (getTabPermissionMode(tab, plugin) === 'plan') {
    const restoreMode = tab.state.prePlanPermissionMode ?? 'normal';
    try {
      await updatePlanModeUI(tab, plugin, restoreMode);
    } finally {
      if (getTabPermissionMode(tab, plugin) !== 'plan') {
        tab.state.prePlanPermissionMode = null;
      }
    }
  }
}

/**
 * Creates a new Tab instance with all required state.
 */
export function createTab(options: TabCreateOptions): TabData {
  const {
    plugin,
    containerEl,
    conversation,
    tabId,
    onStreamingChanged,
    onAttentionChanged,
    onConversationIdChanged,
  } = options;

  const id = tabId ?? generateTabId();

  const contentEl = containerEl.createDiv({ cls: 'claudian-plus-tab-content claudian-plus-hidden' });

  let tab: TabData | null = null;

  const state = new ChatState({
    onStreamingStateChanged: (isStreaming) => {
      onStreamingChanged?.(isStreaming);
      tab?.ui.interruptButton?.updateDisplay(isStreaming);
      tab?.ui.sendButton?.updateDisplay(isStreaming);
    },
    onAttentionChanged: onAttentionChanged,
    onConversationChanged: onConversationIdChanged,
  });

  // Create subagent manager with no-op callback.
  // This placeholder is replaced in initializeTabControllers() with the actual
  // callback that updates the StreamController. We defer the real callback
  // because StreamController doesn't exist until controllers are initialized.
  const subagentManager = new SubagentManager(() => {});

  const dom = buildTabDOM(contentEl);
  state.queueIndicatorEl = dom.queueIndicatorEl;

  const isBound = !!conversation?.id;
  const restoredDraftModel = typeof options.draftModel === 'string'
    ? options.draftModel.trim()
    : '';
  const defaultProviderId = options.defaultProviderId
    ?? ProviderRegistry.resolveDefaultChatProviderId(plugin.settings)
    ?? undefined;
  const draftModel = isBound
    ? null
    : (restoredDraftModel || resolveBlankTabModel(plugin, defaultProviderId));
  const initialProviderId = conversation?.providerId
    ?? (draftModel
      ? getEnabledProviderForModel(draftModel, plugin.settings)
      : ProviderRegistry.resolveNewConversationProviderId(plugin.settings));
  const session = new TabSession({
    id,
    lifecycleState: isBound ? 'bound_cold' : 'blank',
    draftModel,
    providerId: initialProviderId,
    conversationId: conversation?.id ?? null,
  });
  const runtimeSupervisor = session.runtimeSupervisor;

  tab = {
    session,
    get id() {
      return session.id;
    },
    get lifecycleState() {
      return session.lifecycleState;
    },
    set lifecycleState(value) {
      session.lifecycleState = value;
    },
    hydrationState: isBound ? 'idle' : 'ready',
    get draftModel() {
      return session.draftModel;
    },
    set draftModel(value) {
      session.draftModel = value;
    },
    get providerId() {
      return session.providerId;
    },
    set providerId(value) {
      session.providerId = value;
    },
    get conversationId() {
      return session.conversationId;
    },
    set conversationId(value) {
      session.conversationId = value;
    },
    get service() {
      return runtimeSupervisor.current;
    },
    set service(runtime) {
      runtimeSupervisor.setCurrent(runtime);
    },
    runtimeSupervisor,
    serviceInitialized: false,
    uiInitialized: false,
    state,
    controllers: {
      selectionController: null,
      browserSelectionController: null,
      canvasSelectionController: null,
      activeContextObserver: null,
      conversationController: null,
      streamController: null,
      inputController: null,
      navigationController: null,
      uiStatePersistence: null,
    },
    services: {
      subagentManager,
      instructionRefineService: null,
      titleGenerationService: null,
    },
    ui: {
      contextTray: null,
      fileContextManager: null,
      imageContextManager: null,
      modelSelector: null,
      modeSelector: null,
      thinkingBudgetSelector: null,
      externalContextSelector: null,
      mcpServerSelector: null,
      permissionToggle: null,
      serviceTierToggle: null,
      sessionConfigPopover: null,
      slashCommandDropdown: null,
      instructionModeManager: null,
      bangBashModeManager: null,
      contextUsageMeter: null,
      statusPanel: null,
      turnNavigator: null,
      sendButton: null,
      interruptButton: null,
    },
    dom,
    renderer: null,
  };

  return tab;
}

/**
 * Builds the DOM structure for a tab.
 */
function buildTabDOM(contentEl: HTMLElement): TabDOMElements {
  const messagesWrapperEl = contentEl.createDiv({ cls: 'claudian-plus-messages-wrapper' });
  const messagesEl = messagesWrapperEl.createDiv({ cls: 'claudian-plus-messages' });
  const welcomeEl = messagesEl.createDiv({ cls: 'claudian-plus-welcome' });
  const statusPanelContainerEl = contentEl.createDiv({ cls: 'claudian-plus-status-panel-container' });
  const inputComposerEl = contentEl.createDiv({ cls: 'claudian-plus-input-composer' });
  const inputContainerEl = inputComposerEl.createDiv({ cls: 'claudian-plus-input-container' });
  const queueIndicatorEl = inputContainerEl.createDiv({ cls: 'claudian-plus-input-queue-row' });
  const navRowEl = inputContainerEl.createDiv({ cls: 'claudian-plus-input-nav-row' });
  const inputWrapper = inputContainerEl.createDiv({ cls: 'claudian-plus-input-wrapper' });
  const contextRowEl = inputWrapper.createDiv({ cls: 'claudian-plus-context-row' });
  const inputEl = inputWrapper.createEl('textarea', {
    cls: 'claudian-plus-input',
    attr: {
      placeholder: t('chat.input.placeholder'),
      rows: '3',
      dir: 'auto',
    },
  });

  return {
    contentEl,
    messagesEl,
    welcomeEl,
    statusPanelContainerEl,
    inputComposerEl,
    inputContainerEl,
    queueIndicatorEl,
    inputWrapper,
    inputEl,
    navRowEl,
    contextRowEl,
    composerSession: null,
    composerReferenceSink: null,
    eventCleanups: [],
  };
}

/**
 * Initializes the tab's chat runtime for the send path.
 *
 * This is the ONLY place a runtime is created. Called from:
 * - ensureServiceInitialized() in InputController.sendMessage()
 *
 * Session sync is passive (state update only). The runtime is started
 * on demand by query() inside the send path.
 */
export async function initializeTabService(
  tab: TabData,
  plugin: FeatureHost,
  conversationOverride?: Conversation | null,
): Promise<void>;
export async function initializeTabService(
  tab: TabData,
  plugin: FeatureHost,
  _legacyArg: unknown,
  conversationOverride?: Conversation | null,
): Promise<void>;
export async function initializeTabService(
  tab: TabData,
  plugin: FeatureHost,
  argOrOverride?: unknown,
  maybeOverride?: Conversation | null,
): Promise<void> {
  if (tab.lifecycleState === 'closing') {
    return;
  }

  // Support legacy 4-arg call sites (3rd arg was previously an MCP manager)
  const conversationOverride = isConversationLike(argOrOverride)
    ? argOrOverride
    : (argOrOverride === null ? null : maybeOverride);

  const conversation = conversationOverride ?? (
    tab.conversationId
      ? await plugin.getConversationById(tab.conversationId)
      : null
  );
  if (isClosingLifecycleState(tab.lifecycleState)) {
    return;
  }
  const providerId = getTabProviderId(tab, plugin, conversation);
  await ProviderWorkspaceRegistry.ensureInitialized(plugin.providerHost, providerId, 'tab-runtime');
  if (isClosingLifecycleState(tab.lifecycleState)) {
    return;
  }
  refreshTabWorkspaceServices(tab, plugin);
  const selectedModel = conversation
    ? resolveConversationModel(plugin.settings, providerId, conversation).model
    : getTabSelectedModel(tab, plugin);

  if (tab.serviceInitialized && tab.service?.providerId === providerId) {
    return;
  }

  let service: ChatRuntime | null = null;
  let unsubscribeReadyState: (() => void) | null = null;
  const previousService = tab.service;

  try {
    if (previousService) {
      cleanupTabRuntime(tab);
    }

    const runtime = ProviderRegistry.createChatRuntime({
      plugin: plugin.providerHost,
      providerId,
    });
    service = runtime;
    unsubscribeReadyState = runtime.onReadyStateChange(() => {});
    tab.dom.eventCleanups.push(() => unsubscribeReadyState?.());

    // Passive sync: set session state without starting the runtime process.
    // The runtime starts on demand when query() is called.
    const hasMessages = conversation ? conversation.messages.length > 0 : false;
    const externalContextPaths = conversation && hasMessages
      ? conversation.externalContextPaths || []
      : (plugin.settings.persistentExternalContextPaths || []);
    const runtimeConversationState = conversation
      ?? (selectedModel ? { sessionId: null, selectedModel } : null);
    runtime.syncConversationState(runtimeConversationState, externalContextPaths);

    // Re-check after async operations — tab may have been closed during init
    if (isClosingLifecycleState(tab.lifecycleState)) {
      unsubscribeReadyState?.();
      service?.cleanup();
      return;
    }


    tab.providerId = providerId;
    tab.service = service;
    tab.serviceInitialized = true;

    // Update lifecycle state
    if (tab.lifecycleState === 'blank') {
      tab.draftModel = null;
    }
    tab.lifecycleState = 'bound_active';
  } catch (error) {
    // Clean up partial state on failure
    unsubscribeReadyState?.();
    service?.cleanup();
    tab.service = null;
    tab.serviceInitialized = false;

    // Re-throw to let caller handle (e.g., show error to user)
    throw error;
  }
}

function isConversationLike(value: unknown): value is Conversation {
  return !!value
    && typeof value === 'object'
    && typeof (value as Conversation).id === 'string'
    && Array.isArray((value as Conversation).messages);
}

function initializeContextManagers(tab: TabData, plugin: FeatureHost): void {
  const { dom } = tab;
  const app = plugin.app;
  const contextTray = tab.ui.contextTray;
  if (!contextTray) {
    throw new Error('Composer context tray must be initialized before context managers');
  }

  tab.ui.fileContextManager = new FileContextManager(
    app,
    dom.contextRowEl,
    dom.inputEl,
    {
      getExcludedTags: () => plugin.settings.excludedTags,
      getExternalContexts: () => tab.ui.externalContextSelector?.getExternalContexts() || [],
      onChipsChanged: () => {
        const manager = tab.ui.fileContextManager;
        if (!manager || !dom.composerReferenceSink) return;
        const references: VaultContextReference[] = [
          ...[...manager.getAttachedFiles()].map(path => ({ path, kind: 'file' as const })),
          ...[...manager.getAttachedFolders()].map(path => ({ path, kind: 'folder' as const })),
        ];
        dom.composerReferenceSink(references);
      },
    },
    dom.inputContainerEl,
    contextTray,
  );
  tab.ui.fileContextManager.setMcpManager(getProviderMcpManager(getTabProviderId(tab, plugin)));

  tab.ui.imageContextManager = new ImageContextManager(
    dom.inputContainerEl,
    dom.inputEl,
    {
      onImagesChanged: () => tab.ui.sendButton?.updateDisplay(),
    },
    dom.contextRowEl,
    contextTray,
  );
}

async function openVaultReference(
  plugin: FeatureHost,
  path: string,
  kind: 'file' | 'folder',
): Promise<void> {
  const abstractFile = plugin.app.vault.getAbstractFileByPath(path);
  if (kind === 'file' && abstractFile instanceof TFile) {
    await plugin.app.workspace.getLeaf().openFile(abstractFile);
    return;
  }
  if (kind !== 'folder' || !(abstractFile instanceof TFolder)) return;

  for (const leaf of plugin.app.workspace.getLeavesOfType('file-explorer')) {
    const view = leaf.view as unknown;
    if (typeof view !== 'object' || view === null) continue;
    const revealInFolder = (view as Record<string, unknown>).revealInFolder;
    if (typeof revealInFolder !== 'function') continue;
    revealInFolder.call(view, abstractFile);
    return;
  }
}

function initializeComposerEnhancement(tab: TabData, plugin: FeatureHost): void {
  // Idempotent: the CodeMirror composer is heavyweight, so it is mounted lazily
  // on first tab activation rather than for every restored tab at startup.
  if (tab.dom.composerSession) return;

  const enhancement = plugin.settings.enableLivePreviewComposer === false
    ? null
    : plugin.getComposerEnhancement?.() ?? null;
  if (!enhancement) return;

  const { dom } = tab;
  dom.composerSession = enhancement.mount({
    app: plugin.app,
    sourceEl: dom.inputEl,
    inputWrapperEl: dom.inputWrapper,
    dropZoneEl: dom.inputWrapper,
    initialReferences: [],
    onReferencesDropped: references => {
      for (const reference of references) {
        if (reference.kind === 'file') {
          tab.ui.fileContextManager?.attachFilePath(reference.path);
        } else {
          tab.ui.fileContextManager?.attachFolderPath(reference.path);
        }
      }
    },
    onOpenReference: reference => {
      void openVaultReference(plugin, reference.path, reference.kind);
    },
    setReferenceSink: sink => { dom.composerReferenceSink = sink; },
  });

  // Push the currently attached references so chips render immediately on mount.
  const manager = tab.ui.fileContextManager;
  if (manager && dom.composerReferenceSink) {
    dom.composerReferenceSink([
      ...[...manager.getAttachedFiles()].map(path => ({ path, kind: 'file' as const })),
      ...[...manager.getAttachedFolders()].map(path => ({ path, kind: 'folder' as const })),
    ]);
  }

  dom.eventCleanups.push(() => {
    dom.composerSession?.destroy();
    dom.composerSession = null;
    dom.composerReferenceSink = null;
  });
}

function initializeSlashCommands(
  tab: TabData,
  getHiddenCommands?: () => Set<string>,
  catalogInfo?: { config: ProviderCommandDropdownConfig; getEntries: () => Promise<ProviderCommandEntry[]> } | null,
): void {
  const { dom } = tab;

  tab.ui.slashCommandDropdown = new SlashCommandDropdown(
    dom.inputContainerEl,
    dom.inputEl,
    {
      onSelect: () => {},
      onHide: () => {},
    },
    {
      hiddenCommands: getHiddenCommands?.() ?? new Set(),
      providerConfig: catalogInfo?.config,
      getProviderEntries: catalogInfo?.getEntries,
    }
  );
}

/**
 * Initializes instruction mode and todo panel for a tab.
 */
function initializeInstructionAndTodo(tab: TabData, plugin: FeatureHost): void {
  const { dom } = tab;

  syncTabProviderServices(tab, plugin);
  ensureTitleGenerationService(tab, plugin);
  tab.ui.instructionModeManager = new InstructionModeManagerClass(
    dom.inputEl,
    {
      onSubmit: async (rawInstruction) => {
        await tab.controllers.inputController?.handleInstructionSubmit(rawInstruction);
      },
      getInputWrapper: () => dom.inputWrapper,
    }
  );

  // Bang bash mode (! command execution)
  if (isBangBashEnabled(plugin.settings)) {
    const vaultPath = getVaultPath(plugin.app);
    if (vaultPath) {
      const enhancedPath = getEnhancedPath();
      const bashService = new BangBashService(vaultPath, enhancedPath);

      tab.ui.bangBashModeManager = new BangBashModeManagerClass(
        dom.inputEl,
        {
          onSubmit: async (command) => {
            const statusPanel = tab.ui.statusPanel;
            if (!statusPanel) return;
            const ownerConversationId = tab.state.currentConversationId;

            const id = `bash-${Date.now()}`;
            statusPanel.addBashOutput({ id, command, status: 'running', output: '' });

            const result = await bashService.execute(command);
            // Shell commands can outlive a tab or conversation. Do not render
            // their late result into a destroyed panel or another chat.
            if (
              tab.lifecycleState === 'closing'
              || tab.ui.statusPanel !== statusPanel
              || tab.state.currentConversationId !== ownerConversationId
            ) {
              return;
            }
            const output = [result.stdout, result.stderr, result.error].filter(Boolean).join('\n').trim();
            const status = result.exitCode === 0 ? 'completed' : 'error';
            statusPanel.updateBashOutput(id, { status, output, exitCode: result.exitCode });
          },
          getInputWrapper: () => dom.inputWrapper,
        }
      );
    }
  }

  tab.ui.statusPanel = new StatusPanel();
  tab.ui.statusPanel.mount(dom.statusPanelContainerEl);
}

function isBangBashEnabled(settings: Record<string, unknown>): boolean {
  return ProviderRegistry.getEnabledProviderIds(settings).some((providerId) => (
    ProviderRegistry.getChatUIConfig(providerId).isBangBashEnabled?.(settings) ?? false
  ));
}

/**
 * Creates and wires the input toolbar for a tab.
 */
function initializeInputToolbar(
  tab: TabData,
  plugin: FeatureHost,
  getProviderCatalogConfig?: () => ProviderCatalogInfo,
  onProviderChanged?: (providerId: ProviderId) => void | Promise<void>,
): void {
  const { dom } = tab;

  const inputToolbar = dom.inputWrapper.createDiv({ cls: 'claudian-plus-input-toolbar' });

  // Blank-tab UI config wrapper that returns mixed model options
  const blankTabUIConfigProxy = (): ProviderChatUIConfig => {
    const draftProvider = tab.draftModel
      ? getEnabledProviderForModel(tab.draftModel, plugin.settings)
      : ProviderRegistry.resolveNewConversationProviderId(plugin.settings);
    const baseConfig = ProviderRegistry.getChatUIConfig(draftProvider);
    return {
      ...baseConfig,
      getModelOptions: (settings: Record<string, unknown>) =>
        getBlankTabModelOptions(settings),
    };
  };

  const toolbarComponents = createInputToolbar(inputToolbar, {
    getUIConfig: () => {
      if (tab.lifecycleState === 'blank') {
        return blankTabUIConfigProxy();
      }
      return getTabChatUIConfig(tab, plugin);
    },
    getCapabilities: () => getTabCapabilities(tab, plugin),
    getSettings: () => getTabSettingsSnapshot(tab, plugin),
    getEnvironmentVariables: () => plugin.getActiveEnvironmentVariables(),
    onModelChange: async (model: string) => {
      // A first send creates its runtime asynchronously. Letting the picker
      // change provider in that window can make the eventual runtime disagree
      // with the model shown in the toolbar (and can reconfigure an in-flight
      // session midway through a turn).
      if (
        tab.state.isStreaming
        || tab.state.isCreatingConversation
        || tab.state.isSwitchingConversation
      ) {
        feedbackBus.info('model.change.blocked', 'Cannot change model while a conversation is active.');
        return;
      }

      // For blank tabs, update draft model and derive provider
      if (tab.lifecycleState === 'blank') {
        const previousProvider = tab.providerId;
        tab.draftModel = model;
        const newProvider = getEnabledProviderForModel(
          model,
          plugin.settings,
        );
        const didProviderChange = newProvider !== previousProvider;
        if (tab.service) {
          cleanupTabRuntime(tab);
        }
        tab.providerId = newProvider;
        if (didProviderChange) {
          syncTabProviderServices(tab, plugin);
        }
        syncSlashCommandDropdownForProvider(tab, plugin, getProviderCatalogConfig);

        const uiConfig = ProviderRegistry.getChatUIConfig(newProvider);
        if (didProviderChange) {
          await onProviderChanged?.(newProvider);
        }
        await uiConfig.prepareModelMetadata?.(
          model,
          getProviderSettingsSnapshotWithModel(plugin.settings, newProvider, model),
          { plugin: plugin.providerHost },
        );
        tab.ui.thinkingBudgetSelector?.updateDisplay();
        tab.ui.serviceTierToggle?.updateDisplay();
        tab.ui.modelSelector?.updateDisplay();
        tab.ui.modeSelector?.updateDisplay();
        // Re-render options (provider may have changed reasoning controls)
        tab.ui.modelSelector?.renderOptions();
        tab.ui.modeSelector?.renderOptions();
        applyProviderUIGating(tab, plugin);
        return;
      }

      // For bound tabs, reject cross-provider model changes
      const boundProvider = tab.providerId;
      const modelProvider = getProviderForModel(model, plugin.settings);
      if (modelProvider !== boundProvider) {
        feedbackBus.blocked('provider.switch.bound', 'Cannot switch provider on a bound session. Start a new tab instead.');
        tab.ui.modelSelector?.updateDisplay();
        return;
      }

      const uiConfig: ProviderChatUIConfig = getTabChatUIConfig(tab, plugin);
      const normalizedModel = normalizeProviderModelSelection(boundProvider, plugin.settings, model) ?? model;
      const providerSettings = getProviderSettingsSnapshotWithModel(
        plugin.settings,
        boundProvider,
        normalizedModel,
      ) as TabProviderSettings;

      if (tab.conversationId) {
        await plugin.updateConversation(tab.conversationId, {
          selectedModel: normalizedModel,
        });
        const updatedConversation = plugin.getConversationSync(tab.conversationId);
        if (updatedConversation && tab.service?.providerId === boundProvider) {
          const hasMessages = updatedConversation.messages.length > 0;
          const externalContextPaths = tab.ui.externalContextSelector?.getExternalContexts()
            ?? (hasMessages
              ? updatedConversation.externalContextPaths ?? []
              : plugin.settings.persistentExternalContextPaths ?? []);
          tab.service.syncConversationState(updatedConversation, externalContextPaths);
        }
      }

      await uiConfig.prepareModelMetadata?.(
        normalizedModel,
        providerSettings,
        { plugin: plugin.providerHost },
      );
      tab.ui.thinkingBudgetSelector?.updateDisplay();
      tab.ui.serviceTierToggle?.updateDisplay();
      tab.ui.modelSelector?.updateDisplay();
      tab.ui.modelSelector?.renderOptions();

      // Recalculate context usage percentage for the new model's context window
      const currentUsage = tab.state.usage;
      if (currentUsage) {
        const newContextWindow = uiConfig.getContextWindowSize(
          normalizedModel,
          providerSettings.customContextLimits,
          providerSettings,
        );
        tab.state.usage = recalculateUsageForModel(
          currentUsage,
          normalizedModel,
          newContextWindow,
          {
            overrideContextWindow: isContextWindowPinned(
              uiConfig,
              normalizedModel,
              providerSettings.customContextLimits,
            ),
          },
        );
      }
      syncContextMeterSelectability(tab, plugin);
      tab.ui.contextUsageMeter?.update(tab.state.usage);
      refreshSessionConfigSummary(tab, plugin);
    },
    onModeChange: async (mode: string) => {
      await updateTabProviderSettings(tab, plugin, (settings) => {
        getTabChatUIConfig(tab, plugin).applyModeSelection?.(mode, settings);
      });
      tab.ui.modeSelector?.updateDisplay();
      tab.ui.modeSelector?.renderOptions();
      refreshSessionConfigSummary(tab, plugin);
    },
    onThinkingBudgetChange: async (budget: string) => {
      await updateTabProviderSettings(tab, plugin, (settings) => {
        const model = getTabSelectedModel(tab, plugin) ?? settings.model;
        settings.thinkingBudget = budget;
        getTabChatUIConfig(tab, plugin).applyReasoningSelection?.(model, budget, settings);
      });
      refreshSessionConfigSummary(tab, plugin);
    },
    onEffortLevelChange: async (effort: string) => {
      await updateTabProviderSettings(tab, plugin, (settings) => {
        const model = getTabSelectedModel(tab, plugin) ?? settings.model;
        settings.effortLevel = effort;
        getTabChatUIConfig(tab, plugin).applyReasoningSelection?.(model, effort, settings);
      });
      refreshSessionConfigSummary(tab, plugin);
    },
    onServiceTierChange: async (serviceTier: string) => {
      await updateTabProviderSettings(tab, plugin, (settings) => {
        settings.serviceTier = serviceTier;
      });
      tab.ui.serviceTierToggle?.updateDisplay();
      refreshSessionConfigSummary(tab, plugin);
    },
    onSandboxModeChange: async (mode: SandboxMode) => {
      if (mode === 'full') {
        const accepted = await confirm(
          plugin.app,
          t('chat.permission.sandbox.fullConfirm'),
          t('chat.permission.sandbox.fullConfirmAccept'),
        );
        if (!accepted) return;
      }
      await plugin.mutateSettings((settings) => {
        settings.sandboxMode = mode;
      });
      tab.ui.permissionToggle?.updateDisplay();
    },
    onPermissionModeChange: async (mode: string) => {
      await updateTabProviderSettings(tab, plugin, (settings) => {
        const uiConfig = getTabChatUIConfig(tab, plugin);
        if (uiConfig.applyPermissionMode) {
          uiConfig.applyPermissionMode(mode, settings);
        } else {
          settings.permissionMode = mode;
        }
      });
      tab.ui.permissionToggle?.updateDisplay();
      dom.inputWrapper.toggleClass(
        'claudian-plus-input-plan-mode',
        mode === 'plan' && getTabCapabilities(tab, plugin).supportsPlanMode,
      );
    },
    onContextWindowChange: async (tokens: number | null) => {
      const model = getTabSettingsSnapshot(tab, plugin).model;
      if (!model) {
        return;
      }

      await plugin.mutateSettings((settings) => {
        settings.customContextLimits ??= {};
        if (tokens === null) {
          // "Provider default" removes the pin so the model's real window and
          // its provider-reported percentage take over again.
          delete settings.customContextLimits[model];
        } else {
          settings.customContextLimits[model] = tokens;
        }
      });

      // The stored window is what the percentage is measured against, so the
      // current usage has to be re-expressed against it immediately.
      const providerSettings = getTabSettingsSnapshot(tab, plugin);
      const uiConfig = getTabChatUIConfig(tab, plugin);
      const contextWindow = uiConfig.getContextWindowSize(
        model,
        providerSettings.customContextLimits,
        providerSettings,
      );
      if (tab.state.usage) {
        tab.state.usage = recalculateUsageForModel(
          tab.state.usage,
          model,
          contextWindow,
          {
            overrideContextWindow: tokens === null
              ? false
              : isContextWindowPinned(uiConfig, model, providerSettings.customContextLimits),
          },
        );
      }
      tab.ui.contextUsageMeter?.update(tab.state.usage);
      tab.ui.modelSelector?.renderOptions();
      refreshSessionConfigSummary(tab, plugin);
    },
    onSend: () => {
      void tab.controllers.inputController?.sendMessage();
    },
    canSend: () => !tab.state.isCreatingConversation
      && !tab.state.isSwitchingConversation
      && (dom.inputEl.value.trim().length > 0 || (tab.ui.imageContextManager?.hasImages?.() ?? false)),
    onInterrupt: () => {
      tab.controllers.inputController?.cancelStreaming();
      dom.inputEl.focus();
    },
    isStreaming: () => tab.state.isStreaming,
  });

  tab.ui.modelSelector = toolbarComponents.modelSelector;
  tab.ui.modeSelector = toolbarComponents.modeSelector;
  tab.ui.thinkingBudgetSelector = toolbarComponents.thinkingBudgetSelector;
  tab.ui.contextUsageMeter = toolbarComponents.contextUsageMeter;
  tab.ui.externalContextSelector = toolbarComponents.externalContextSelector;
  tab.ui.mcpServerSelector = toolbarComponents.mcpServerSelector;
  tab.ui.permissionToggle = toolbarComponents.permissionToggle;
  tab.ui.serviceTierToggle = toolbarComponents.serviceTierToggle;
  tab.ui.sessionConfigPopover = toolbarComponents.sessionConfigPopover ?? null;
  tab.ui.sendButton = toolbarComponents.sendButton ?? null;
  tab.ui.interruptButton = toolbarComponents.interruptButton ?? null;
  tab.ui.sendButton?.updateDisplay(tab.state.isStreaming);
  tab.ui.interruptButton?.updateDisplay(tab.state.isStreaming);

  tab.ui.mcpServerSelector.setMcpManager(getProviderMcpManager(getTabProviderId(tab, plugin)));
  tab.ui.mcpServerSelector.setOnChange?.(() => {
    refreshSessionConfigSummary(tab, plugin);
  });

  // Sync @-mentions to UI selector
  tab.ui.fileContextManager?.setOnMcpMentionChange((servers) => {
    tab.ui.mcpServerSelector?.addMentionedServers(servers);
    refreshSessionConfigSummary(tab, plugin);
  });

  // Wire external context changes
  tab.ui.externalContextSelector.setOnChange?.(() => {
    tab.ui.fileContextManager?.preScanExternalContexts();
    refreshSessionConfigSummary(tab, plugin);
  });

  // Initialize persistent paths
  tab.ui.externalContextSelector.setPersistentPaths(
    plugin.settings.persistentExternalContextPaths || []
  );

  // Wire persistence changes
  tab.ui.externalContextSelector.setOnPersistenceChange((paths) => {
    void plugin.mutateSettings((settings) => {
      settings.persistentExternalContextPaths = paths;
    });
  });

  // Toolbar widgets already rendered their initial state during createInputToolbar();
  // only the plan-mode class on the wrapper remains to sync before gating.
  syncInputPlanModeClass(tab, plugin);

  // Gate provider-specific UI elements
  applyProviderUIGating(tab, plugin);
}

export interface InitializeTabUIOptions {
  getProviderCatalogConfig?: () => ProviderCatalogInfo;
  onProviderChanged?: (providerId: ProviderId) => void | Promise<void>;
}

/**
 * Initializes the tab's UI components.
 * Call this after the tab is created and before it becomes active.
 */
export function initializeTabUI(
  tab: TabData,
  plugin: FeatureHost,
  options: InitializeTabUIOptions = {}
): void {
  const { dom, state } = tab;

  tab.ui.contextTray = new ComposerContextTray(dom.contextRowEl, {
    onDidChange: () => {
      autoResizeTextarea(dom.inputEl);
      tab.renderer?.scrollToBottomIfNeeded();
    },
  });
  initializeContextManagers(tab, plugin);

  const catalogInfo = options.getProviderCatalogConfig?.() ?? null;
  initializeSlashCommands(
    tab,
    () => getTabHiddenCommands(tab, plugin),
    catalogInfo,
  );

  if (dom.messagesEl.parentElement) {
    tab.ui.turnNavigator = new TurnNavigator(
      dom.messagesEl.parentElement,
      dom.messagesEl,
      {
        side: plugin.settings.outlineSide ?? 'left',
        isStreaming: () => state.isStreaming,
      },
    );
    tab.ui.turnNavigator.setReadingModeActive(state.getReadingMode());
  }

  initializeInstructionAndTodo(tab, plugin);
  initializeInputToolbar(tab, plugin, options.getProviderCatalogConfig, options.onProviderChanged);

  state.callbacks = {
    ...state.callbacks,
    onUsageChanged: (usage) => {
      tab.ui.contextUsageMeter?.update(usage);
    },
    onTodosChanged: (todos) => tab.ui.statusPanel?.updateTodos(todos),
    onReadingModeChanged: (active) => tab.ui.turnNavigator?.setReadingModeActive(active),
    onAutoScrollChanged: () => tab.ui.turnNavigator?.updateVisibility(),
  };

  // ResizeObserver to detect overflow changes (e.g., content growth)
  const resizeObserver = new ResizeObserver(() => {
    tab.ui.turnNavigator?.updateVisibility();
  });
  resizeObserver.observe(dom.messagesEl);
  dom.eventCleanups.push(() => resizeObserver.disconnect());
}

export interface ForkContext {
  messages: ChatMessage[];
  providerId?: ProviderId;
  sourceSessionId: string;
  sourceProviderState?: Record<string, unknown>;
  sourceSelectedModel?: string;
  resumeAt: string;
  sourceTitle?: string;
  /** 1-based index used for fork title suffix (counts only non-interrupt user messages). */
  forkAtUserMessage?: number;
  currentNote?: string;
}

function deepCloneMessages(messages: ChatMessage[]): ChatMessage[] {
  if (typeof structuredClone === 'function') {
    return structuredClone(messages);
  }
  return JSON.parse(JSON.stringify(messages)) as ChatMessage[];
}

function isClosingLifecycleState(state: TabData['lifecycleState']): boolean {
  return state === 'closing';
}

function countUserMessagesForForkTitle(messages: ChatMessage[]): number {
  // Keep fork numbering stable by excluding non-semantic user messages.
  return messages.filter(m => m.role === 'user' && !m.isInterrupt && !m.isRebuiltContext).length;
}

interface ForkSource {
  providerId?: ProviderId;
  sourceSessionId: string;
  sourceProviderState?: Record<string, unknown>;
  sourceSelectedModel?: string;
  sourceTitle?: string;
  currentNote?: string;
}

/**
 * Resolves session ID and conversation metadata needed for forking.
 * Prefers the live service session ID; falls back to persisted conversation metadata.
 * Shows a notice and returns null when no session can be resolved.
 */
function resolveForkSource(tab: TabData, plugin: FeatureHost): ForkSource | null {
  const conversation = tab.conversationId
    ? plugin.getConversationSync(tab.conversationId)
    : null;

  // Delegate session ID resolution to the runtime when available;
  // fall back to persisted conversation metadata when no runtime is active.
  const sourceSessionId = tab.service
    ? tab.service.resolveSessionIdForFork(conversation ?? null)
    : ProviderRegistry
      .getConversationHistoryService(conversation?.providerId ?? tab.providerId)
      .resolveSessionIdForConversation(conversation);

  if (!sourceSessionId) {
    feedbackBus.blocked('fork.noSession', t('chat.fork.failed', { error: t('chat.fork.errorNoSession') }));
    return null;
  }

  const providerId = getTabProviderId(tab, plugin, conversation);

  return {
    providerId,
    sourceSessionId,
    sourceProviderState: conversation?.providerState,
    sourceSelectedModel: conversation
      ? resolveConversationModel(plugin.settings, providerId, conversation).model
      : getTabSelectedModel(tab, plugin) ?? undefined,
    sourceTitle: conversation?.title,
    currentNote: conversation?.currentNote,
  };
}

async function handleForkRequest(
  tab: TabData,
  plugin: FeatureHost,
  userMessageId: string,
  forkRequestCallback: (forkContext: ForkContext) => Promise<void>,
): Promise<void> {
  const { state } = tab;

  if (!getTabCapabilities(tab, plugin).supportsFork) {
    feedbackBus.blocked('fork.unsupported', 'Fork is not supported by this provider.');
    return;
  }

  if (state.isStreaming) {
    feedbackBus.info('fork.unavailable.streaming', t('chat.fork.unavailableStreaming'));
    return;
  }

  const msgs = state.messages;
  const userIdx = msgs.findIndex(m => m.id === userMessageId);
  if (userIdx === -1) {
    feedbackBus.blocked('fork.messageNotFound', t('chat.fork.failed', { error: t('chat.fork.errorMessageNotFound') }));
    return;
  }

  if (!msgs[userIdx].userMessageId) {
    feedbackBus.blocked('fork.noUuid', t('chat.fork.unavailableNoUuid'));
    return;
  }

  const rewindCtx = findRewindContext(msgs, userIdx);
  if (!rewindCtx.hasResponse || !rewindCtx.prevAssistantUuid) {
    feedbackBus.blocked('fork.noResponse', t('chat.fork.unavailableNoResponse'));
    return;
  }

  const source = resolveForkSource(tab, plugin);
  if (!source) return;

  await forkRequestCallback({
    messages: deepCloneMessages(msgs.slice(0, userIdx)),
    providerId: source.providerId,
    sourceSessionId: source.sourceSessionId,
    sourceProviderState: source.sourceProviderState,
    sourceSelectedModel: source.sourceSelectedModel,
    resumeAt: rewindCtx.prevAssistantUuid,
    sourceTitle: source.sourceTitle,
    forkAtUserMessage: countUserMessagesForForkTitle(msgs.slice(0, userIdx + 1)),
    currentNote: source.currentNote,
  });
}

async function handleForkAll(
  tab: TabData,
  plugin: FeatureHost,
  forkRequestCallback: (forkContext: ForkContext) => Promise<void>,
): Promise<void> {
  const { state } = tab;

  if (!getTabCapabilities(tab, plugin).supportsFork) {
    feedbackBus.blocked('fork.unsupported', 'Fork is not supported by this provider.');
    return;
  }

  if (state.isStreaming) {
    feedbackBus.info('fork.unavailable.streaming', t('chat.fork.unavailableStreaming'));
    return;
  }

  const msgs = state.messages;
  if (msgs.length === 0) {
    feedbackBus.info('fork.command.noMessages', t('chat.fork.commandNoMessages'));
    return;
  }

  let lastAssistantUuid: string | undefined;
  for (let i = msgs.length - 1; i >= 0; i--) {
    if (msgs[i].role === 'assistant' && msgs[i].assistantMessageId) {
      lastAssistantUuid = msgs[i].assistantMessageId;
      break;
    }
  }

  if (!lastAssistantUuid) {
    feedbackBus.blocked('fork.command.noAssistantUuid', t('chat.fork.commandNoAssistantUuid'));
    return;
  }

  const source = resolveForkSource(tab, plugin);
  if (!source) return;

  await forkRequestCallback({
    messages: deepCloneMessages(msgs),
    providerId: source.providerId,
    sourceSessionId: source.sourceSessionId,
    sourceProviderState: source.sourceProviderState,
    sourceSelectedModel: source.sourceSelectedModel,
    resumeAt: lastAssistantUuid,
    sourceTitle: source.sourceTitle,
    forkAtUserMessage: countUserMessagesForForkTitle(msgs) + 1,
    currentNote: source.currentNote,
  });
}

export function initializeTabControllers(
  tab: TabData,
  plugin: FeatureHost,
  component: Component,
  forkRequestCallback?: (forkContext: ForkContext) => Promise<void>,
  openConversation?: (conversationId: string) => Promise<void>,
  getProviderCatalogConfig?: () => ProviderCatalogInfo,
): void {

  const { dom, state, services, ui } = tab;

  // Create renderer
  tab.renderer = new MessageRenderer(
    plugin,
    component,
    dom.messagesEl,
    (id, mode) => tab.controllers.conversationController!.rewind(id, mode),
    forkRequestCallback
      ? (id) => handleForkRequest(tab, plugin, id, forkRequestCallback)
      : undefined,
    () => getTabCapabilities(tab, plugin),
    () => tab.state.getReadingMode(),
    {
      continueConversation: (prompt, context) => {
        const inputController = tab.controllers.inputController;
        if (!inputController) return;
        void inputController.sendMessage({
          content: buildUiContinuationPrompt(prompt, context),
        });
      },
      openExternal: (url) => {
        activeWindow.open(url, '_blank', 'noopener');
      },
      copyText: (text) => {
        void navigator.clipboard.writeText(text);
      },
    },
  );

  // Persist generated-UI widget state for the tab's active conversation and
  // restore it when the conversation is reopened.
  tab.controllers.uiStatePersistence = new UiStatePersistenceController({
    host: plugin,
    renderer: tab.renderer,
  });

  // Selection controller
  tab.controllers.selectionController = new SelectionController(
    plugin.app,
    ui.contextTray!,
    dom.inputEl,
    undefined,
    [dom.contentEl, dom.inputComposerEl, ...getSharedSelectionFocusScopeEls(component)],
  );

  tab.controllers.browserSelectionController = new BrowserSelectionController(
    plugin.app,
    ui.contextTray!,
    dom.inputEl,
  );

  tab.controllers.activeContextObserver = new ActiveContextObserver(plugin.app, {
    getFileMode: (path) => plugin.settings.ambientFileModes?.[path],
    setFileMode: (path, mode) => {
      void plugin.mutateSettings((settings) => {
        const modes = { ...(settings.ambientFileModes ?? {}) };
        if (mode === 'auto') {
          delete modes[path];
        } else {
          modes[path] = mode;
        }
        settings.ambientFileModes = modes;
      }).catch(() => undefined);
    },
  });
  if (ui.contextTray) {
    tab.controllers.activeContextObserver.subscribe((snapshot) => {
      if (tab.controllers.activeContextObserver && ui.contextTray) {
        updateAmbientIndicator(ui.contextTray, tab.controllers.activeContextObserver, snapshot);
      }
    });
  }

  tab.controllers.canvasSelectionController = new CanvasSelectionController(
    plugin.app,
    ui.contextTray!,
    dom.inputEl,
    undefined,
    (context: CanvasSelectionContext, action: CanvasContextAction) => {
      if (action === 'neighbors') {
        new CanvasNeighborsModal(plugin.app, context).open();
        return;
      }
      dom.inputEl.value = buildCanvasActionPrompt(context, action);
      dom.inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      dom.inputEl.focus();
    },
  );

  tab.controllers.streamController = new StreamController({
    plugin,
    state,
    renderer: tab.renderer,
    subagentManager: services.subagentManager,
    getMessagesEl: () => dom.messagesEl,
    getFileContextManager: () => ui.fileContextManager,
    updateQueueIndicator: () => tab.controllers.inputController?.updateQueueIndicator(),
    getAgentService: () => tab.service,
    enqueueBackgroundWork: (work) => enqueueTabBackgroundWork(tab, work),
    persistConversation: async () => {
      if (tab.state.currentConversationId) {
        await tab.controllers.conversationController?.save(false);
      }
    },
  });

  // Wire subagent callback now that StreamController exists
  // DOM updates for async subagents are handled by SubagentManager directly;
  // this callback handles message persistence.
  services.subagentManager.setCallback(
    (subagent) => {
      tab.controllers.streamController?.onAsyncSubagentStateChange(subagent);
    }
  );

  tab.controllers.conversationController = new ConversationController(
    {
      plugin,
      state,
      renderer: tab.renderer,
      subagentManager: services.subagentManager,
      getHistoryDropdown: () => null, // Tab doesn't have its own history dropdown
      getWelcomeEl: () => dom.welcomeEl,
      setWelcomeEl: (el) => { dom.welcomeEl = el; },
      getMessagesEl: () => dom.messagesEl,
      getInputEl: () => dom.inputEl,
      getFileContextManager: () => ui.fileContextManager,
      getImageContextManager: () => ui.imageContextManager,
      getMcpServerSelector: () => ui.mcpServerSelector,
      getExternalContextSelector: () => ui.externalContextSelector,
      clearQueuedMessage: () => tab.controllers.inputController?.clearQueuedMessage(),
      getTitleGenerationService: () => services.titleGenerationService,
      getStatusPanel: () => ui.statusPanel,
      onConversationReset: () => dom.composerSession?.onConversationReset(),
      getAgentService: () => tab.service, // Use tab's service instead of plugin's
      getSelectedModel: () => getTabSelectedModel(tab, plugin),
      dismissPendingInlinePrompts: () => tab.controllers.inputController?.dismissPendingApproval(),
      awaitBackgroundWork: () => tab.session.awaitBackgroundWork(),
      isDisposed: () => tab.lifecycleState === 'closing',
      uiStatePersistence: tab.controllers.uiStatePersistence ?? undefined,
      ensureServiceForConversation: async (conversation) => {
        const nextProviderId = getTabProviderId(tab, plugin, conversation);
        const providerChanged = tab.providerId !== nextProviderId;
        tab.providerId = nextProviderId;

        if (providerChanged) {
          syncTabProviderServices(tab, plugin);
        }

        // Bind session state only — runtime starts on send
        tab.conversationId = conversation?.id ?? null;
        tab.draftModel = null;
        tab.lifecycleState = conversation ? 'bound_cold' : 'blank';
        syncSlashCommandDropdownForProvider(tab, plugin, getProviderCatalogConfig, conversation);

        // If the runtime already exists for the right provider, sync it passively
        if (tab.service && tab.service.providerId === nextProviderId && conversation) {
          const hasMessages = conversation.messages.length > 0;
          const externalContextPaths = hasMessages
            ? conversation.externalContextPaths || []
            : (plugin.settings.persistentExternalContextPaths || []);
          tab.service.syncConversationState(conversation, externalContextPaths);
        }

        refreshTabProviderUI(tab, plugin);
        applyProviderUIGating(tab, plugin);
      },
    },
    {
      onNewConversation: () => {
        // Reset to blank state and drop the bound runtime so the next send
        // reinitializes against the currently selected blank-tab provider.
        const previousProviderId = tab.providerId;
        cleanupTabRuntime(tab);
        tab.lifecycleState = 'blank';
        tab.draftModel = resolveBlankTabModel(plugin, previousProviderId);
        tab.conversationId = null;
        tab.providerId = getTabProviderId(tab, plugin);
        if (tab.providerId !== previousProviderId) {
          syncTabProviderServices(tab, plugin);
        }
        refreshTabProviderUI(tab, plugin);
        applyProviderUIGating(tab, plugin);
        syncSlashCommandDropdownForProvider(tab, plugin, getProviderCatalogConfig);
      },
      onConversationLoaded: () => ui.slashCommandDropdown?.resetSdkSkillsCache(),
      onConversationSwitched: () => ui.slashCommandDropdown?.resetSdkSkillsCache(),
    }
  );

  tab.controllers.inputController = new InputController({
    plugin,
    state,
    renderer: tab.renderer,
    streamController: tab.controllers.streamController,
    selectionController: tab.controllers.selectionController,
    browserSelectionController: tab.controllers.browserSelectionController,
    canvasSelectionController: tab.controllers.canvasSelectionController,
    activeContextObserver: tab.controllers.activeContextObserver,
    conversationController: tab.controllers.conversationController,
    uiStatePersistence: tab.controllers.uiStatePersistence ?? undefined,
    getInputEl: () => dom.inputEl,
    getInputContainerEl: () => dom.inputContainerEl,
    getWelcomeEl: () => dom.welcomeEl,
    getMessagesEl: () => dom.messagesEl,
    getFileContextManager: () => ui.fileContextManager,
    getImageContextManager: () => ui.imageContextManager,
    getMcpServerSelector: () => ui.mcpServerSelector,
    getExternalContextSelector: () => ui.externalContextSelector,
    getInstructionModeManager: () => ui.instructionModeManager,
    getInstructionRefineService: () => services.instructionRefineService,
    getTitleGenerationService: () => services.titleGenerationService,
    getStatusPanel: () => ui.statusPanel,
    generateId: generateMessageId,
    resetInputHeight: () => {
      autoResizeTextarea(dom.inputEl);
      tab.ui.sendButton?.updateDisplay();
    },
    onDraftConsumed: () => dom.composerSession?.onDraftConsumed(),
    getAuxiliaryModel: () => getTabSelectedModel(tab, plugin),
    getAgentService: () => tab.service,
    getSubagentManager: () => services.subagentManager,
    getTabProviderId: () => getTabProviderId(tab, plugin),
    isDisposed: () => isClosingLifecycleState(tab.lifecycleState),
    turnOwner: tab.session,
    ensureServiceInitialized: async () => {
      if (tab.serviceInitialized && tab.lifecycleState === 'bound_active') {
        return true;
      }

      try {
        // For blank tabs on first send: derive provider from draft model
        if (tab.lifecycleState === 'blank' && tab.draftModel) {
          const derivedProvider = getEnabledProviderForModel(
            tab.draftModel,
            plugin.settings,
          );
          tab.providerId = derivedProvider;
        }

        await initializeTabService(tab, plugin);
        if (isClosingLifecycleState(tab.lifecycleState)) {
          return false;
        }
        setupServiceCallbacks(tab, plugin);

        // Transition: lock model selector to bound provider
        refreshTabProviderUI(tab, plugin);
        applyProviderUIGating(tab, plugin);
        return true;
      } catch (error) {
        feedbackBus.blocked('chat.service.init.failed', error instanceof Error ? error.message : 'Failed to initialize chat service');
        return false;
      }
    },
    openConversation,
    onForkAll: forkRequestCallback
      ? () => handleForkAll(tab, plugin, forkRequestCallback)
      : undefined,
    restorePrePlanPermissionModeIfNeeded: () => restorePrePlanPermissionMode(tab, plugin),
  });

  tab.controllers.navigationController = new NavigationController({
    getMessagesEl: () => dom.messagesEl,
    getInputEl: () => dom.inputEl,
    getSettings: () => plugin.settings.keyboardNavigation,
    isStreaming: () => state.isStreaming,
    shouldSkipEscapeHandling: () => {
      if (ui.instructionModeManager?.isActive()) return true;
      if (ui.bangBashModeManager?.isActive()) return true;
      if (tab.controllers.inputController?.isResumeDropdownVisible()) return true;
      if (ui.slashCommandDropdown?.isVisible()) return true;
      if (ui.fileContextManager?.isMentionDropdownVisible()) return true;
      return false;
    },
  });
  tab.controllers.navigationController.initialize();
}

/**
 * Activates a tab (shows it and starts services).
 */
export function activateTab(tab: TabData, plugin: FeatureHost): void {
  tab.dom.contentEl.removeClass('claudian-plus-hidden');
  // Lazily mount the live-preview composer on first activation (idempotent).
  initializeComposerEnhancement(tab, plugin);
  tab.renderer?.resumeWelcomeAnimation();
  tab.controllers.selectionController?.start();
  tab.controllers.browserSelectionController?.start();
  tab.controllers.canvasSelectionController?.start();
  tab.controllers.activeContextObserver?.start();
  // Refresh navigation sidebar visibility (dimensions now available after display)
  tab.ui.turnNavigator?.updateVisibility();
}

/**
 * Deactivates a tab (hides it and stops services).
 */
export function deactivateTab(tab: TabData): void {
  tab.renderer?.pauseWelcomeAnimation();
  tab.ui.turnNavigator?.collapse();
  tab.dom.contentEl.addClass('claudian-plus-hidden');
  tab.controllers.selectionController?.stop();
  tab.controllers.browserSelectionController?.stop();
  tab.controllers.canvasSelectionController?.stop();
  tab.controllers.activeContextObserver?.stop();
}

async function cancelAndAwaitActiveTurn(tab: TabData): Promise<boolean> {
  const activeTurn = tab.session.activeTurn;
  if (!activeTurn) return false;

  tab.state.cancelRequested = true;
  tab.state.bumpStreamGeneration();
  tab.service?.cancel();
  await activeTurn.catch(() => undefined);
  return true;
}

export async function recycleTabRuntime(tab: TabData): Promise<void> {
  const wasSwitchingConversation = tab.state.isSwitchingConversation;
  tab.state.isSwitchingConversation = true;
  tab.session.pauseBackgroundWork();
  try {
    const invalidatedActiveTurn = await cancelAndAwaitActiveTurn(tab);
    await tab.session.awaitBackgroundWork();

    if (invalidatedActiveTurn) {
      cleanupThinkingBlock(tab.state.currentThinkingState);
      tab.controllers.streamController?.resetStreamingState();
      tab.state.resetStreamingState();
    }

    tab.services.subagentManager.orphanAllActive();
    if (tab.state.currentConversationId) {
      await tab.controllers.conversationController?.save(false);
    }
    tab.services.subagentManager.clear();

    tab.runtimeSupervisor.cleanup();
    tab.service = null;
    tab.serviceInitialized = false;
    if (tab.lifecycleState === 'bound_active') {
      tab.lifecycleState = tab.conversationId ? 'bound_cold' : 'blank';
    }
  } finally {
    tab.session.resumeBackgroundWork();
    tab.state.isSwitchingConversation = wasSwitchingConversation;
  }
}

/**
 * Cleans up a tab and releases all resources.
 * Made async to ensure proper cleanup ordering.
 */
export async function destroyTab(tab: TabData): Promise<void> {
  tab.lifecycleState = 'closing';
  tab.session.pauseBackgroundWork();

  tab.controllers.inputController?.dismissPendingApproval();
  await cancelAndAwaitActiveTurn(tab);
  await tab.session.awaitBackgroundWork();
  tab.controllers.streamController?.resetStreamingState?.();

  tab.services.subagentManager.orphanAllActive();
  if (tab.state.currentConversationId) {
    try {
      await tab.controllers.conversationController?.save(false);
    } catch {
      feedbackBus.blocked('tab.backgroundState.saveFailed', 'Background task state could not be saved before closing the tab.');
    }
  }
  tab.services.subagentManager.clear();
  tab.runtimeSupervisor.cleanup();
  tab.service = null;

  tab.controllers.selectionController?.stop();
  tab.controllers.selectionController?.clear();
  tab.controllers.browserSelectionController?.stop();
  tab.controllers.browserSelectionController?.clear();
  tab.controllers.canvasSelectionController?.stop();
  tab.controllers.canvasSelectionController?.clear();
  tab.controllers.navigationController?.dispose();

  cleanupThinkingBlock(tab.state.currentThinkingState);
  tab.state.currentThinkingState = null;

  tab.controllers.inputController?.destroyResumeDropdown();
  tab.ui.fileContextManager?.destroy?.();
  tab.ui.fileContextManager = null;
  tab.ui.imageContextManager?.destroy?.();
  tab.ui.imageContextManager = null;
  tab.ui.modelSelector?.destroy?.();
  tab.ui.modelSelector = null;
  tab.ui.modeSelector = null;
  tab.ui.thinkingBudgetSelector?.destroy?.();
  tab.ui.thinkingBudgetSelector = null;
  tab.ui.externalContextSelector?.destroy?.();
  tab.ui.externalContextSelector = null;
  tab.ui.mcpServerSelector = null;
  tab.ui.permissionToggle?.destroy?.();
  tab.ui.permissionToggle = null;
  tab.ui.serviceTierToggle = null;
  tab.ui.sessionConfigPopover?.destroy?.();
  tab.ui.sessionConfigPopover = null;
  tab.ui.contextUsageMeter?.destroy?.();
  tab.ui.contextUsageMeter = null;
  tab.ui.sendButton?.destroy?.();
  tab.ui.sendButton = null;
  tab.ui.interruptButton?.destroy?.();
  tab.ui.interruptButton = null;
  tab.ui.contextTray?.destroy();
  tab.ui.contextTray = null;
  tab.ui.slashCommandDropdown?.destroy();
  tab.ui.slashCommandDropdown = null;
  tab.ui.instructionModeManager?.destroy();
  tab.ui.instructionModeManager = null;
  tab.ui.bangBashModeManager?.destroy();
  tab.ui.bangBashModeManager = null;
  tab.services.instructionRefineService?.cancel();
  tab.services.instructionRefineService?.resetConversation();
  tab.services.instructionRefineService = null;
  tab.services.titleGenerationService?.cancel();
  tab.services.titleGenerationService = null;
  tab.ui.statusPanel?.destroy();
  tab.ui.statusPanel = null;
  tab.ui.turnNavigator?.destroy();
  tab.ui.turnNavigator = null;
  await tab.controllers.uiStatePersistence?.dispose();
  tab.controllers.uiStatePersistence = null;
  tab.renderer?.dispose();
  tab.renderer = null;

  for (const cleanup of tab.dom.eventCleanups) {
    cleanup();
  }
  tab.dom.eventCleanups.length = 0;

  tab.dom.contentEl.remove();
}

/**
 * Gets the display title for a tab.
 * Uses synchronous access since we only need the title, not messages.
 */
export function getTabTitle(tab: TabData, plugin: FeatureHost): string {
  if (tab.conversationId) {
    const conversation = plugin.getConversationSync(tab.conversationId);
    if (conversation?.title) {
      return conversation.title;
    }
  }
  return 'New Chat';
}

interface TabBackgroundWorkOwner {
  service: ChatRuntime;
  conversationId: string;
  providerSessionId: string | null;
}

function canAcceptTabBackgroundWork(tab: TabData): boolean {
  return tab.lifecycleState !== 'closing'
    && !tab.state.isCreatingConversation
    && !tab.state.isSwitchingConversation;
}

function enqueueTabBackgroundWork(
  tab: TabData,
  work: () => Promise<void>,
): Promise<void> | null {
  if (!canAcceptTabBackgroundWork(tab)) return null;
  return tab.session.enqueueBackgroundWork(work);
}

function ownsTabBackgroundWork(
  tab: TabData,
  owner: TabBackgroundWorkOwner,
): boolean {
  return tab.service === owner.service
    && owner.service.getSessionId() === owner.providerSessionId
    && tab.state.currentConversationId === owner.conversationId
    && tab.conversationId === owner.conversationId;
}

function enqueueOwnedTabBackgroundWork(
  tab: TabData,
  service: ChatRuntime,
  work: (owner: TabBackgroundWorkOwner) => Promise<void>,
): Promise<void> | undefined {
  const conversationId = tab.state.currentConversationId;
  if (
    !canAcceptTabBackgroundWork(tab)
    || tab.service !== service
    || !conversationId
    || tab.conversationId !== conversationId
  ) {
    return undefined;
  }

  const owner: TabBackgroundWorkOwner = {
    service,
    conversationId,
    providerSessionId: service.getSessionId(),
  };
  const pending = tab.session.enqueueBackgroundWork(async () => {
    if (!ownsTabBackgroundWork(tab, owner)) return;
    await work(owner);
  });
  return pending ?? undefined;
}

/** Shared between Tab.ts and TabManager.ts to avoid duplication. */
export function setupServiceCallbacks(tab: TabData, plugin: FeatureHost): void {
  if (tab.service && tab.controllers.inputController) {
    tab.service.setApprovalCallback(
      async (toolName, input, description, options) =>
        await tab.controllers.inputController?.handleApprovalRequest(toolName, input, description, options)
        ?? 'cancel'
    );
    tab.service.setApprovalDismisser(
      () => tab.controllers.inputController?.dismissPendingApprovalPrompt()
    );
    tab.service.setAskUserQuestionCallback(
      async (input, signal) =>
        await tab.controllers.inputController?.handleAskUserQuestion(input, signal)
        ?? null
    );
    tab.service.setExitPlanModeCallback(
      async (input, signal) => {
        const decision = await tab.controllers.inputController?.handleExitPlanMode(input, signal) ?? null;
        // Revert only on approve; feedback and cancel keep plan mode active.
        if (decision !== null && decision.type !== 'feedback') {
          // Only restore permission mode if still in plan mode — user may have toggled out via Shift+Tab
          await restorePrePlanPermissionMode(tab, plugin);
          if (decision.type === 'approve-new-session') {
            tab.state.pendingNewSessionPlan = decision.planContent;
            tab.state.cancelRequested = true;
          }
        }
        return decision;
      }
    );
    const callbackService = tab.service;
    callbackService.setAsyncSubagentCompletionCallback?.((completion) => {
      if (callbackService.getSessionId() !== completion.providerSessionId) return;
      return enqueueOwnedTabBackgroundWork(tab, callbackService, async (owner) => {
        const streamController = tab.controllers.streamController;
        const conversationController = tab.controllers.conversationController;
        if (!streamController || !conversationController) return;

        const applied = await streamController.handleAsyncSubagentCompletion(completion);
        if (applied && ownsTabBackgroundWork(tab, owner)) {
          await conversationController.save(false);
        }
      });
    });
    callbackService.setAutoTurnCallback((result: AutoTurnResult) =>
      enqueueOwnedTabBackgroundWork(tab, callbackService, async (owner) => {
        const rendered = await renderAutoTriggeredTurn(tab, result);
        if (rendered && ownsTabBackgroundWork(tab, owner)) {
          await tab.controllers.conversationController?.save(false);
        }
      })
    );
    tab.service.setPermissionModeSyncCallback((sdkMode) => {
      const mode = sdkMode === 'bypassPermissions' || sdkMode === 'yolo'
        ? 'yolo'
        : sdkMode === 'plan'
        ? 'plan'
        : 'normal';
      const currentMode = getTabPermissionMode(tab, plugin);

      if (currentMode !== mode) {
        let capturedPrePlanMode = false;
        // Save pre-plan mode when entering plan (for Shift+Tab toggle restore)
        if (mode === 'plan' && tab.state.prePlanPermissionMode === null) {
          tab.state.prePlanPermissionMode = currentMode;
          capturedPrePlanMode = true;
        }
        void updatePlanModeUI(tab, plugin, mode).catch((error: unknown) => {
          if (capturedPrePlanMode && getTabPermissionMode(tab, plugin) !== 'plan') {
            tab.state.prePlanPermissionMode = null;
          }
          feedbackBus.blocked('permission.change.failed', error instanceof Error ? error.message : 'Failed to change permission mode.');
        });
      }
    });
  }
}

function generateMessageId(): string {
  return `msg-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
}

/**
 * Renders an auto-triggered turn (e.g., agent response to task-notification)
 * that arrives after the main handler has completed.
 */
function isVisibleAutoTurnChunk(chunk: StreamChunk, hiddenToolIds: Set<string>): boolean {
  switch (chunk.type) {
    case 'text':
      return chunk.content.trim().length > 0;
    case 'thinking':
    case 'notice':
    case 'error':
    case 'tool_output':
    case 'context_compacted':
    case 'subagent_tool_use':
    case 'subagent_tool_result':
      return true;
    case 'tool_use':
      return chunk.name !== TOOL_AGENT_OUTPUT;
    case 'tool_result':
      return !hiddenToolIds.has(chunk.id);
    default:
      return false;
  }
}

function hasVisibleAutoTurnMessageContent(msg: ChatMessage): boolean {
  if (msg.content.trim().length > 0) return true;
  if (msg.toolCalls && msg.toolCalls.length > 0) return true;
  return msg.contentBlocks?.some(block =>
    block.type !== 'text' || block.content.trim().length > 0
  ) ?? false;
}

async function renderAutoTriggeredTurn(tab: TabData, result: AutoTurnResult): Promise<boolean> {
  if (!tab.dom.contentEl.isConnected) {
    return false;
  }

  const { chunks, metadata } = result;
  if (chunks.length === 0) return false;

  const hiddenToolIds = new Set(
    chunks
      .filter((chunk): chunk is Extract<StreamChunk, { type: 'tool_use' }> =>
        chunk.type === 'tool_use' && chunk.name === TOOL_AGENT_OUTPUT
      )
      .map(chunk => chunk.id)
  );
  const hasVisibleContent = chunks.some(chunk => isVisibleAutoTurnChunk(chunk, hiddenToolIds));

  const assistantMsg: ChatMessage = {
    id: metadata.assistantMessageId ?? generateMessageId(),
    role: 'assistant',
    content: '',
    timestamp: Date.now(),
    toolCalls: [],
    contentBlocks: [],
    ...(metadata.assistantMessageId && { assistantMessageId: metadata.assistantMessageId }),
  };

  const previousContentEl = tab.state.currentContentEl;
  const previousTextEl = tab.state.currentTextEl;
  const previousTextContent = tab.state.currentTextContent;
  const previousThinkingState = tab.state.currentThinkingState;

  if (hasVisibleContent) {
    tab.state.addMessage(assistantMsg);
    const msgEl = tab.renderer?.addMessage?.(assistantMsg);
    const contentEl = msgEl?.querySelector<HTMLElement>('.claudian-plus-message-content');
    if (contentEl) {
      if (!previousContentEl) {
        tab.state.toolCallElements.clear();
      }
      tab.state.currentContentEl = contentEl;
      tab.state.currentTextEl = null;
      tab.state.currentTextContent = '';
      tab.state.currentThinkingState = null;
    }
  }

  try {
    for (const chunk of chunks) {
      await tab.controllers.streamController?.handleStreamChunk(chunk, assistantMsg);
    }

    if (hasVisibleContent && !hasVisibleAutoTurnMessageContent(assistantMsg)) {
      const placeholder = '(background task completed)';
      assistantMsg.content = placeholder;
      await tab.controllers.streamController?.appendText(placeholder);
    }

    if (hasVisibleContent) {
      await tab.controllers.streamController?.finalizeCurrentThinkingBlock(assistantMsg);
      await tab.controllers.streamController?.finalizeCurrentTextBlock(assistantMsg);
    }
  } finally {
    if (hasVisibleContent) {
      tab.controllers.streamController?.hideThinkingIndicator();
      tab.services.subagentManager.resetStreamingState?.();
      tab.state.currentContentEl = previousContentEl;
      tab.state.currentTextEl = previousTextEl;
      tab.state.currentTextContent = previousTextContent;
      tab.state.currentThinkingState = previousThinkingState;
      tab.renderer?.scrollToBottom();
    }
  }
  return true;
}

export async function updatePlanModeUI(
  tab: TabData,
  plugin: FeatureHost,
  mode: string,
): Promise<void> {
  const providerId = getTabProviderId(tab, plugin);
  const uiConfig = ProviderRegistry.getChatUIConfig(providerId);
  try {
    await plugin.mutateSettings((settings) => {
      const snapshot = getWritableTabSettingsSnapshot(tab, plugin, settings);
      if (uiConfig.applyPermissionMode) {
        uiConfig.applyPermissionMode(mode, snapshot);
      } else {
        snapshot.permissionMode = mode;
      }
      ProviderSettingsCoordinator.commitProviderSettingsSnapshot(
        settings,
        providerId,
        snapshot,
      );
    });
  } finally {
    const activeMode = getTabPermissionMode(tab, plugin);
    tab.ui.permissionToggle?.updateDisplay();
    tab.dom.inputWrapper.toggleClass(
      'claudian-plus-input-plan-mode',
      activeMode === 'plan' && getTabCapabilities(tab, plugin).supportsPlanMode,
    );
  }
}
