import {
  CooperativeIdleScheduler,
  StagedStartupCoordinator,
  StartupPhase,
  StartupProfiler,
} from './core/performance';
// Must run before any SDK imports to patch Electron/Node.js realm incompatibility
import { patchSetMaxListenersForElectron } from './utils/electronCompat';
patchSetMaxListenersForElectron();

StartupProfiler.finishModuleEvaluation();

import type { Editor, WorkspaceLeaf } from 'obsidian';
import { MarkdownView, Notice, Platform, Plugin, TFile } from 'obsidian';

import { ConversationRepository } from './app/conversations/ConversationRepository';
import { ClaudianPlusProviderHost } from './app/providers/ClaudianPlusProviderHost';
import { DEFAULT_CLAUDIAN_PLUS_SETTINGS } from './app/settings/defaultSettings';
import { adoptLegacyDeviceKey, createRuntimeStateStore, RUNTIME_DEVICE_KEY, type RuntimeStateStore } from './app/settings/runtimeState';
import type { ConditionalSettingsMutation } from './app/settings/SettingsCoordinator';
import { SettingsCoordinator, type SettingsMutation } from './app/settings/SettingsCoordinator';
import { SharedStorageService } from './app/storage/SharedStorageService';
import {
  AuxiliaryRequestGate,
  resolveAuxiliarySavingMode,
  setSharedBackgroundRequestGate,
} from './core/auxiliary/AuxiliaryRequestPolicy';
import {
  buildConstitutionBlock,
  ConstitutionStore,
  DEFAULT_CONSTITUTION_FOLDER,
} from './core/constitution';
import {
  DEFAULT_GLOBAL_MEMORY_MAX_CHARS,
  DEFAULT_GLOBAL_MEMORY_MAX_LINES,
  GlobalMemoryStore,
} from './core/memory';
import {
  ObsidianToolBridge,
  type ObsidianToolBridgeHandle,
  undoLastCanvasWrite,
} from './core/obsidian';
import { resolveGenerativeUiInstruction } from './core/prompt/generativeUi';
import {
  buildGlobalMemoryInjection,
  shouldConstitutionShadowGlobalMemory,
} from './core/prompt/globalMemory';
import { getEnabledProviderForModel } from './core/providers/modelRouting';
import {
  getEnvironmentVariablesForScope as getScopedEnvironmentVariables,
  getRuntimeEnvironmentText,
  setEnvironmentVariablesForScope,
} from './core/providers/providerEnvironment';
import { ProviderRegistry } from './core/providers/ProviderRegistry';
import {
  ProviderSettingsCoordinator,
  type SettingsReconciliationResult,
} from './core/providers/ProviderSettingsCoordinator';
import { ProviderWorkspaceRegistry } from './core/providers/ProviderWorkspaceRegistry';
import type {
  ProviderCliResolutionContext,
  ProviderId,
} from './core/providers/types';
import type { AppTabManagerState } from './core/providers/types';
import { DEFAULT_CHAT_PROVIDER_ID } from './core/providers/types';
import type { AgentSkillRegistry} from './core/skills/AgentSkillRegistry';
import { createAgentSkillRegistry } from './core/skills/AgentSkillRegistry';
import { AgentSkillRepository } from './core/skills/AgentSkillRepository';
import { HomeFileAdapter } from './core/storage/HomeFileAdapter';
import { VaultFileAdapter } from './core/storage/VaultFileAdapter';
import type {
  ClaudianPlusSettings,
  Conversation,
  ConversationMeta,
  SessionMetadata,
} from './core/types';
import {
  VIEW_TYPE_CLAUDIAN_PLUS,
} from './core/types';
import type { ChatViewPlacement, EnvironmentScope } from './core/types/settings';
import { openPluginSettings } from './features/chat/actions/ActionableOutputController';
import { ClaudianPlusView } from './features/chat/ClaudianPlusView';
import { LivePreviewComposerEnhancement } from './features/chat/composer/LivePreviewComposerEnhancement';
import type { ComposerEnhancement } from './features/chat/composer/types';
import { registerFileMenu } from './features/chat/fileMenu';
import { QuickAgentInputModal } from './features/chat/QuickAgentInputModal';
import {
  type NoteUiEmbedHandle,
  registerNoteUiEmbed,
} from './features/chat/rendering/NoteUiEmbed';
import { InlineEditModal, type InlineEditModelOption, InlineEditService } from './features/inline-edit';
import {
  buildCreateMocPrompt,
  buildSuggestTagsPrompt,
  buildSummarizeNotePrompt,
  mergeTagsIntoFrontmatter,
  parseTagInput,
} from './features/notes/noteCommands';
import { ClaudianPlusSettingTab } from './features/settings/ClaudianPlusSettings';
import { getLocale, setLocale, t } from './i18n/i18n';
import type { Locale } from './i18n/types';
import { cleanupLegacyLoopbackObsidianMcp, registerBuiltInProviders } from './providers';
import { feedbackBus } from './shared/feedback/FeedbackBus';
import { configureDeviceSettingsKeyStore, getHostnameKey } from './utils/env';
import { isRecord } from './utils/guards';
import { revealWorkspaceLeaf } from './utils/obsidianCompat';
import { getVaultPath } from './utils/path';

function isClaudianPlusView(value: unknown): value is ClaudianPlusView {
  return !!value
    && typeof value === 'object'
    && typeof (value as { getTabManager?: unknown }).getTabManager === 'function';
}

function readPendingProviderSessionInvalidations(
  settings: Record<string, unknown>,
): Map<ProviderId, number> {
  const registeredProviderIds = new Set(ProviderRegistry.getRegisteredProviderIds());
  const value = settings.pendingProviderSessionInvalidations;
  const pending = new Map<ProviderId, number>();
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return pending;
  }

  for (const [providerId, generation] of Object.entries(value)) {
    if (
      registeredProviderIds.has(providerId)
      && typeof generation === 'number'
      && Number.isSafeInteger(generation)
      && generation > 0
    ) {
      pending.set(providerId, generation);
    }
  }
  return pending;
}

function serializePendingProviderSessionInvalidations(
  pending: ReadonlyMap<ProviderId, number>,
): Partial<Record<string, number>> {
  return Object.fromEntries(
    Array.from(pending.entries()).sort(([left], [right]) => left.localeCompare(right)),
  );
}

function hasSamePendingProviderSessionInvalidations(
  value: unknown,
  pending: ReadonlyMap<ProviderId, number>,
): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const entries = Object.entries(value);
  return entries.length === pending.size
    && entries.every(([providerId, generation]) => pending.get(providerId) === generation);
}

export default class ClaudianPlusPlugin extends Plugin {
  settings!: ClaudianPlusSettings;
  storage!: SharedStorageService;
  readonly idleScheduler = new CooperativeIdleScheduler();
  readonly startupCoordinator = new StagedStartupCoordinator({ scheduler: this.idleScheduler });
  readonly providerHost = new ClaudianPlusProviderHost(this);
  private _globalMemoryStore: GlobalMemoryStore | null = null;
  private _constitutionStore: ConstitutionStore | null = null;
  private _constitutionStoreFolder: string | null = null;
  private _auxiliaryRequestGate: AuxiliaryRequestGate | null = null;
  private backgroundUsageSaveTimer: number | null = null;
  private hasPendingUsageSave = false;

  private agentSkillRepository: AgentSkillRepository | null = null;
  private agentSkillRegistry: AgentSkillRegistry | null = null;
  private settingsCoordinator!: SettingsCoordinator<ClaudianPlusSettings>;
  private conversationRepository!: ConversationRepository;
  private lastKnownTabManagerState: AppTabManagerState | null = null;
  private pendingSessionMetadataScan = false;
  private pendingEnvironmentInvalidationGenerations = new Map<ProviderId, number>();
  private blockedEnvironmentInvalidationGenerations = new Map<ProviderId, number>();
  private environmentUpdateTail: Promise<void> = Promise.resolve();
  private isLoadingRemainingSessionMetadata = false;
  private hasLoadedAllSessionMetadata = false;
  private sessionMetadataLoadTimer: number | null = null;
  private remainingSessionMetadataLoad: Promise<void> | null = null;
  private isUnloading = false;
  private obsidianToolBridge: ObsidianToolBridge | null = null;
  private noteUiEmbed: NoteUiEmbedHandle | null = null;

  async onload() {
    StartupProfiler.startOnload();
    try {
      // Phase 0: Register built-in providers and load initial settings
      this.startupCoordinator.registerPhase0Task('provider-registration', () => {
        registerBuiltInProviders();
      });
      this.startupCoordinator.registerPhase0Task('settings-load', () => {
        return this.loadSettings({ deferNonRestoredSessionMetadata: true });
      });
      this.startupCoordinator.registerPhase0Task('background-request-gate', () => {
        setSharedBackgroundRequestGate(this.getAuxiliaryRequestGate());
      });
      await this.startupCoordinator.advanceToPhase(StartupPhase.Phase0_ShellReady);
      if (!this.settings) {
        throw new Error('Claudian Plus startup failed: settings did not load during Phase 0.');
      }
      this.initializeDeviceSettingsKey({ materialize: true });

      this.registerView(
        VIEW_TYPE_CLAUDIAN_PLUS,
        (leaf) => new ClaudianPlusView(leaf, this)
      );

      // Feedback chrome (toast/drawer) lives in the panel; the bus needs the
      // host-side hooks it must not import itself.
      feedbackBus.configure({
        openSettings: () => openPluginSettings(this.app),
        env: () => ({
          version: this.manifest.version,
          locale: getLocale(),
          theme: activeDocument.body.classList.contains('theme-dark') ? 'dark' : 'light',
          platform: Platform.isWin ? 'windows' : Platform.isMacOS ? 'macos' : 'linux',
        }),
      });

      // Register file explorer "Add to Claudian Plus" context menu action.
      registerFileMenu({
        app: this.app,
        activateView: () => this.activateView(),
        getView: () => this.getView(),
        registerEvent: (eventRef) => this.registerEvent(eventRef),
        sendPromptToChat: (prompt) => this.sendPromptToChat(prompt),
      });

      // Generated interfaces embedded in notes render through the chat's own
      // block renderer; settings are already loaded by Phase 0 above.
      this.noteUiEmbed = registerNoteUiEmbed({
        app: this.app,
        registerCodeBlockProcessor: (language, handler) => (
          this.registerMarkdownCodeBlockProcessor(language, handler)
        ),
        getSettings: () => this.settings,
        prefillChat: (prompt) => { void this.sendPromptToChat(prompt); },
      });

      this.addRibbonIcon('bot', 'Open Claudian Plus', () => {
        void this.activateView();
      });

      this.addCommand({
        id: 'open-view',
        name: 'Open chat view',
        callback: () => {
          void this.activateView();
        },
      });

      this.addCommand({
        id: 'open-feedback-log',
        name: 'Open activity log',
        callback: () => {
          void this.activateView().then(() => feedbackBus.openLog());
        },
      });

      this.addCommand({
        id: 'new-tab',
        name: 'New tab',
        checkCallback: (checking: boolean) => {
          if (!this.canCreateNewTab()) return false;

          if (!checking) {
            void this.openNewTab();
          }
          return true;
        },
      });

      this.addCommand({
        id: 'new-session',
        name: 'New session (in current tab)',
        checkCallback: (checking: boolean) => {
          const view = this.getView();
          if (!view) return false;

          const tabManager = view.getTabManager();
          if (!tabManager) return false;

          const activeTab = tabManager.getActiveTab();
          if (!activeTab) return false;

          if (activeTab.state.isStreaming) return false;

          if (!checking) {
            void tabManager.createNewConversation();
          }
          return true;
        },
      });

      this.addCommand({
        id: 'close-current-tab',
        name: 'Close current tab',
        checkCallback: (checking: boolean) => {
          const view = this.getView();
          if (!view) return false;

          const tabManager = view.getTabManager();
          if (!tabManager) return false;

          if (!checking) {
            const activeTabId = tabManager.getActiveTabId();
            if (activeTabId) {
              void tabManager.closeTab(activeTabId);
            }
          }
          return true;
        },
      });

      this.addCommand({
        id: 'inline-edit',
        name: 'Inline edit with AI',
        editorCheckCallback: (checking: boolean, editor: Editor, ctx: unknown) => {
          if (!(ctx instanceof MarkdownView)) return false;
          if (!checking) {
            const preferredProviderId = ProviderRegistry.resolveNewConversationProviderId(this.settings);
            const activeContext = this.getActiveChatContext();
            const defaultProviderId = activeContext?.providerId ?? preferredProviderId;
            const modelOptions: InlineEditModelOption[] = [];
            const seenModels = new Set<string>();
            for (const pid of ProviderRegistry.getEnabledProviderIds(this.settings)) {
              if (ProviderRegistry.resolveAuxQueryProviderId(this.settings, pid) !== pid) {
                continue;
              }
              for (const option of ProviderRegistry.getChatUIConfig(pid).getModelOptions(this.settings)) {
                if (seenModels.has(option.value)) {
                  continue;
                }
                seenModels.add(option.value);
                modelOptions.push({
                  value: option.value,
                  label: option.label,
                  group: pid,
                });
              }
            }
            const candidateModel = activeContext?.model
              ?? (typeof this.settings.model === 'string' && this.settings.model.trim()
                ? this.settings.model.trim()
                : undefined);
            const resolvedInitialModel = (
              candidateModel && modelOptions.some((option) => option.value === candidateModel)
            )
              ? candidateModel
              : modelOptions[0]?.value;
            let selectedModel = resolvedInitialModel;

            const runnerFactory = () => {
              const routedProviderId = selectedModel
                ? getEnabledProviderForModel(selectedModel, this.settings, defaultProviderId)
                : defaultProviderId;
              const providerId = ProviderRegistry.resolveAuxQueryProviderId(
                this.settings,
                routedProviderId,
              ) ?? routedProviderId;
              return ProviderRegistry.createAuxQueryRunner(this, providerId);
            };
            const service = new InlineEditService(runnerFactory);
            const modal = new InlineEditModal({
              app: this.app,
              editor,
              view: ctx,
              service,
              modelOptions,
              initialModel: resolvedInitialModel,
              onModelChange: (model) => {
                selectedModel = model;
              },
            });
            modal.open();
          }
          return true;
        },
      });

      this.addCommand({
        id: 'copy-startup-diagnostics',
        name: 'Copy startup diagnostics',
        callback: async () => {
          const copied = await StartupProfiler.copyToClipboard();
          new Notice(copied ? 'Startup diagnostics copied to clipboard.' : 'Failed to copy startup diagnostics.');
        },
      });

      this.addCommand({
        id: 'check-provider-cli-health',
        name: 'Check provider CLI health',
        callback: async () => {
          const providerIds = ProviderRegistry.getEnabledProviderIds(this.settings);
          const results = await Promise.all(providerIds.map(async (providerId) => {
            try {
              const path = await this.getResolvedProviderCliPath(providerId);
              return `${ProviderRegistry.getProviderDisplayName(providerId)}: ${path ?? 'not found'}`;
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              return `${ProviderRegistry.getProviderDisplayName(providerId)}: ${message}`;
            }
          }));
          new Notice(results.length > 0 ? results.join('\n') : 'No providers are enabled.');
        },
      });

      this.addCommand({
        id: 'quick-agent-input',
        name: 'Quick agent input',
        callback: () => {
          new QuickAgentInputModal(this.app, (prompt) => this.sendPromptToChat(prompt)).open();
        },
      });

      this.addCommand({
        id: 'undo-last-canvas-write',
        name: 'Undo last canvas write',
        callback: async () => {
          try {
            const result = await undoLastCanvasWrite(this.app.vault);
            new Notice(`Canvas write undone: ${result.path}`);
          } catch (error) {
            new Notice(error instanceof Error ? error.message : String(error));
          }
        },
      });

      this.addCommand({
        id: 'open-agent-constitution',
        name: 'Open agent constitution (soul / rules / memory)',
        callback: async () => {
          const store = this.getConstitutionStore();
          const legacyMemory = await this.getGlobalMemoryStore().loadRaw().catch(() => null);
          const migration = await store.migrateIfNeeded({
            legacySystemPrompt: this.settings.systemPrompt,
            legacyMemoryContent: legacyMemory,
          });
          const paths = store.getPaths();
          const soulFile = this.app.vault.getAbstractFileByPath(paths.soulPath);
          if (soulFile instanceof TFile) {
            await this.app.workspace.getLeaf(false).openFile(soulFile);
          }
          if (migration.createdFiles.length > 0) {
            feedbackBus.success(
              'constitution.ready',
              t('commands.constitutionInitialized', { folder: migration.folder }),
            );
          }
        },
      });

      this.addCommand({
        id: 'summarize-current-note',
        name: 'Summarize current note',
        editorCallback: (_editor: Editor, ctx) => {
          const view = ctx instanceof MarkdownView
            ? ctx
            : this.app.workspace.getActiveViewOfType(MarkdownView);
          const file = view?.file;
          if (!file) {
            feedbackBus.info('notes.noActiveNote', t('commands.openNoteFirst'));
            return;
          }
          const prompt = buildSummarizeNotePrompt(file.basename);
          void this.sendPromptToChat(prompt, [file.path]);
        },
      });

      this.addCommand({
        id: 'suggest-tags-for-current-note',
        name: 'Suggest tags for current note',
        editorCallback: (_editor: Editor, ctx) => {
          const view = ctx instanceof MarkdownView
            ? ctx
            : this.app.workspace.getActiveViewOfType(MarkdownView);
          const file = view?.file;
          if (!file) {
            feedbackBus.info('notes.noActiveNote', t('commands.openNoteFirst'));
            return;
          }
          const prompt = buildSuggestTagsPrompt(file.basename);
          void this.sendPromptToChat(prompt, [file.path]);
        },
      });

      this.addCommand({
        id: 'apply-tags-to-frontmatter',
        name: 'Apply tags to current note frontmatter',
        editorCallback: (_editor: Editor, ctx) => {
          const view = ctx instanceof MarkdownView
            ? ctx
            : this.app.workspace.getActiveViewOfType(MarkdownView);
          const file = view?.file;
          if (!file) {
            feedbackBus.info('notes.noActiveNote', t('commands.openNoteFirst'));
            return;
          }
          new QuickAgentInputModal(this.app, async (rawInput) => {
            const parsedTags = parseTagInput(rawInput);
            if (parsedTags.length === 0) {
              feedbackBus.info('notes.tagsEmpty', t('commands.applyTagsEmpty'));
              return;
            }
            await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
              fm.tags = mergeTagsIntoFrontmatter(fm.tags, parsedTags);
            });
            feedbackBus.success(
              'notes.tagsApplied',
              t('commands.applyTagsSuccess', {
                count: String(parsedTags.length),
                file: file.basename,
              }),
            );
          }, t('commands.applyTagsPlaceholder')).open();
        },
      });

      this.addCommand({
        id: 'create-moc-for-topic',
        name: 'Create MOC for topic',
        callback: () => {
          new QuickAgentInputModal(this.app, async (topic) => {
            const prompt = buildCreateMocPrompt(topic);
            await this.sendPromptToChat(prompt);
          }, t('commands.createMocPlaceholder')).open();
        },
      });

      this.addSettingTab(new ClaudianPlusSettingTab(this.app, this));

      // Phase 1: Advance to Phase 1 (Active tab & default provider ready)
      await this.startupCoordinator.advanceToPhase(StartupPhase.Phase1_ActiveTabReady);

      // Phase 2: Register background / idle maintenance services
      this.startupCoordinator.registerIdleTask(
        'legacy-data-check',
        'Check legacy data presence',
        () => this.checkLegacyDataPresence(),
        'idle',
      );
      // Defer non-UI background maintenance tasks until Obsidian's workspace layout is ready
      const schedulePhase2 = () => {
        if (this.isUnloading) return;

        void this.startupCoordinator.advanceToPhase(StartupPhase.Phase2_IdleBackground);
      };

      if (typeof this.app.workspace?.onLayoutReady === 'function') {
        this.app.workspace.onLayoutReady(schedulePhase2);
      } else {
        schedulePhase2();
      }

      this.scheduleRemainingSessionMetadataLoad();
    } finally {
      StartupProfiler.finishOnload();
    }
  }

  onunload(): void {
    setSharedBackgroundRequestGate(null);
    this.isUnloading = true;
    this.noteUiEmbed?.dispose();
    this.noteUiEmbed = null;
    this.startupCoordinator.dispose();
    this.idleScheduler.dispose();
    if (this.sessionMetadataLoadTimer !== null) {
      window.clearTimeout(this.sessionMetadataLoadTimer);
      this.sessionMetadataLoadTimer = null;
    }
    if (this.backgroundUsageSaveTimer !== null) {
      window.clearTimeout(this.backgroundUsageSaveTimer);
      this.backgroundUsageSaveTimer = null;
    }
    if (this.hasPendingUsageSave) {
      this.hasPendingUsageSave = false;
      void this.saveSettings().catch(() => undefined);
    }
    StartupProfiler.freeze();
    void this.persistOpenTabStates().catch(() => undefined);
    void this.obsidianToolBridge?.stop();
    this.obsidianToolBridge = null;
    void ProviderWorkspaceRegistry.disposeInitialized();
  }

  /** Lazily expose native Obsidian APIs to external provider subprocesses. */
  async ensureObsidianToolBridge(): Promise<ObsidianToolBridgeHandle> {
    if (this.isUnloading) {
      throw new Error('Obsidian tool bridge is unavailable while the plugin is unloading.');
    }
    this.obsidianToolBridge ??= new ObsidianToolBridge(this.app);
    return this.obsidianToolBridge.start();
  }

  private async persistOpenTabStates(): Promise<void> {
    for (const view of this.getAllViews()) {
      const state = view.getPersistedTabState();
      if (state) {
        await this.persistTabManagerState(state);
      }
    }
  }

  async activateView() {
    const { workspace } = this.app;
    let leaf = workspace.getLeavesOfType(VIEW_TYPE_CLAUDIAN_PLUS)[0];

    if (!leaf) {
      const newLeaf = this.getLeafForPlacement(this.settings.chatViewPlacement);
      if (newLeaf) {
        await newLeaf.setViewState({
          type: VIEW_TYPE_CLAUDIAN_PLUS,
          active: true,
        });
        leaf = newLeaf;
      }
    }

    if (leaf) {
      await revealWorkspaceLeaf(workspace, leaf);
    }
  }

  private getLeafForPlacement(placement: ChatViewPlacement): WorkspaceLeaf | null {
    const { workspace } = this.app;
    switch (placement) {
      case 'main-tab':
        return workspace.getLeaf('tab');
      case 'left-sidebar':
        return workspace.getLeftLeaf(false);
      case 'right-sidebar':
        return workspace.getRightLeaf(false);
    }
  }

  private canCreateNewTab(): boolean {
    const hasClaudianPlusLeaf = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLAUDIAN_PLUS).length > 0;
    const view = this.getView();
    const tabManager = view?.getTabManager();

    if (tabManager) {
      return tabManager.canCreateTab();
    }

    if (hasClaudianPlusLeaf) {
      return false;
    }

    return this.getLastKnownOpenTabCount() < this.getMaxTabsLimit();
  }

  private async ensureViewOpen(): Promise<ClaudianPlusView | null> {
    const existingView = this.getView();
    if (existingView) {
      return existingView;
    }

    await this.activateView();
    return this.getView();
  }

  private async openNewTab(): Promise<void> {
    const existingView = this.getView();
    if (existingView) {
      await existingView.createNewTab();
      return;
    }

    const restoredTabCount = this.getLastKnownOpenTabCount();
    const view = await this.ensureViewOpen();
    if (!view) {
      return;
    }

    // A cold-open view creates its initial tab during restore. Avoid stacking
    // an extra blank tab on top when there was no prior layout to restore.
    if (restoredTabCount === 0) {
      return;
    }

    await view.createNewTab();
  }

  /**
   * Opens the Claudian Plus sidebar and fills the active tab's input with a prompt.
   * Optionally attaches file paths as context mentions.
   */
  private async sendPromptToChat(prompt: string, contextFiles?: string[]): Promise<void> {
    const view = await this.ensureViewOpen();
    if (!view) {
      new Notice('Cannot send to chat: Claudian Plus view not available.');
      return;
    }
    await view.whenReady();

    // Get or create a blank tab
    let tab = view.getActiveTab();
    if (!tab || tab.conversationId) {
      const tabCreated = await view.createNewTab();
      // At the tab limit the only remaining tab is a live conversation. Writing
      // the external prompt there would silently hijack an unrelated turn, so
      // stop; createNewTab has already explained the limit through a Notice.
      if (!tabCreated) {
        return;
      }
      tab = view.getActiveTab();
    }

    if (tab) {
      const inputEl = tab.dom.inputEl;
      // Keep the composer user-visible text clean. Automatic vault retrieval
      // is applied once by InputController when the turn is actually sent.
      inputEl.value = prompt;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));

      // Attach context files if provided.
      if (contextFiles && contextFiles.length > 0) {
        const fcm = tab.ui.fileContextManager;
        if (fcm) {
          for (const filePath of contextFiles) {
            fcm.attachFilePath(filePath);
          }
        }
      }

      inputEl.focus();
    } else {
      new Notice('Could not send to chat: tab not available (max tabs reached?).');
    }
  }

  private initializeDeviceSettingsKey(
    options: { deferPersist?: boolean; materialize?: boolean } = {},
  ): boolean {
    let initialized = false;
    const ensureRuntimeState = (): Record<string, string> => {
      this.settings.runtimeState ??= {};
      return this.settings.runtimeState;
    };
    const readKey = (): string | null => {
      const value = this.settings.runtimeState?.[RUNTIME_DEVICE_KEY];
      return typeof value === 'string' ? value : null;
    };
    const writeKey = (value: string): void => {
      if (options.deferPersist) {
        const state = ensureRuntimeState();
        if (state[RUNTIME_DEVICE_KEY] !== value) {
          state[RUNTIME_DEVICE_KEY] = value;
          initialized = true;
        }
        return;
      }
      this.getRuntimeStateStore().set(RUNTIME_DEVICE_KEY, value);
    };

    // Wire the persisted runtime-state store before any provider settings
    // migration reads `getHostnameKey()`, otherwise startup generates a
    // throwaway UUID and drops saved per-device CLI paths.
    if (readKey() === null) {
      const adopted = adoptLegacyDeviceKey(this.settings);
      if (adopted !== null) {
        writeKey(adopted);
      }
    }
    configureDeviceSettingsKeyStore({
      get: readKey,
      set: options.deferPersist ? () => undefined : (value) => writeKey(value),
    });
    if (options.materialize) {
      void getHostnameKey();
    }
    return initialized;
  }

  async loadSettings(options: { deferNonRestoredSessionMetadata?: boolean } = {}) {
    this.hasLoadedAllSessionMetadata = false;
    this.storage = new SharedStorageService(this);
    // Parallelize independent I/O: settings load and tab manager state are separate sources.
    const [settingsResult, tabManagerState] = await Promise.all([
      this.storage.initialize(),
      this.storage.getTabManagerState(),
    ]);
    const { claudianPlus, hasPersistedSettings } = settingsResult;
    this.lastKnownTabManagerState = tabManagerState;

    this.settings = {
      ...DEFAULT_CLAUDIAN_PLUS_SETTINGS,
      ...claudianPlus,
    };
    const didInitializeDeviceKey = this.initializeDeviceSettingsKey({ deferPersist: true });
    setLocale((this.settings.locale || 'en') as Locale);
    // Fresh installs get the lightweight welcome animation by default while
    // upgrades keep the legacy Three.js cube they already saw.
    if (this.settings.welcomeAnimationMode === undefined) {
      this.settings.welcomeAnimationMode = hasPersistedSettings ? 'full' : 'lite';
    }
    // Run provider-owned startup migrations (such as legacy endpoint blocks)
    // before provider state is normalized.
    const didMigrateProviderSettings = ProviderSettingsCoordinator.migrateStartupSettings(
      this.settings,
      {
        secretStorage: this.app.secretStorage,
        createId: () => crypto.randomUUID(),
      },
    );
    this.settingsCoordinator = new SettingsCoordinator(
      this.settings,
      async (settings) => {
        ProviderSettingsCoordinator.normalizeProviderSelection(settings);
        ProviderSettingsCoordinator.persistProjectedProviderState(settings);
        await this.storage.saveClaudianPlusSettings(settings);
      },
    );
    const didNormalizePendingSessionInvalidations = this.syncPendingSessionInvalidations();
    this.conversationRepository = new ConversationRepository({
      getSettings: () => this.settings,
      getVaultPath: () => getVaultPath(this.app),
      sessions: this.storage.sessions,
      onConversationDeleted: (conversationId) => this.resetDeletedConversationTabs(conversationId),
    });

    // Plan mode is ephemeral — normalize back to normal on load so the app
    // doesn't start stuck in plan mode after a restart (prePlanPermissionMode is lost)
    if (this.settings.permissionMode === 'plan') {
      this.settings.permissionMode = 'normal';
    }
    if (isRecord(this.settings.savedProviderPermissionMode)) {
      for (const [providerId, mode] of Object.entries(this.settings.savedProviderPermissionMode)) {
        if (mode === 'plan') {
          this.settings.savedProviderPermissionMode[providerId] = 'normal';
        }
      }
    }
    ProviderSettingsCoordinator.resetTransientSettings(this.settings);

    const deferRemainingMetadata = options.deferNonRestoredSessionMetadata === true;
    const restoredMetadataPromise = deferRemainingMetadata
      ? this.loadRestoredSessionMetadata(tabManagerState)
      : null;

    const didNormalizeProviderSelection = ProviderSettingsCoordinator.normalizeProviderSelection(
      this.settings,
    );
    const didNormalizeModelVariants = this.normalizeModelVariantSettings();

    const initialMetadataScan = await StartupProfiler.runAsync(
      deferRemainingMetadata ? 'restored-session-metadata-load' : 'session-metadata-load',
      async () => deferRemainingMetadata
        ? {
          metadata: await (restoredMetadataPromise ?? this.loadRestoredSessionMetadata(tabManagerState)),
          complete: false,
          invalidMetadataCount: 0,
        }
        : this.storage.sessions.scanMetadata(),
    );
    const initialMetadata = initialMetadataScan.metadata;
    StartupProfiler.recordCount('restored-session-metadata-count', initialMetadata.length);
    StartupProfiler.recordCount('session-metadata-count', initialMetadata.length);
    StartupProfiler.recordCount(
      'invalid-session-metadata-count',
      initialMetadataScan.invalidMetadataCount,
    );
    this.conversationRepository.replaceAll(initialMetadata.map(meta => (
      this.createConversationMetadataShell(meta)
    )).sort(
      (a, b) => (b.lastResponseAt ?? b.updatedAt) - (a.lastResponseAt ?? a.updatedAt)
    ));
    setLocale(this.settings.locale as Locale);

    const backfilledConversations = this.conversationRepository.backfillResponseTimestamps();

    const reconciliation = this.reconcileModelWithEnvironment();
    this.markPendingSessionInvalidations(
      this.settings,
      reconciliation.environmentChangedProviderIds,
    );
    const pendingInvalidatedConversations = ProviderSettingsCoordinator
      .invalidateConversationSessions(
        this.conversationRepository.getAll(),
        Array.from(this.pendingEnvironmentInvalidationGenerations.keys()),
      );
    const completedInvalidationGenerations = initialMetadataScan.complete
      ? new Map(this.pendingEnvironmentInvalidationGenerations)
      : new Map<ProviderId, number>();

    ProviderSettingsCoordinator.projectActiveProviderState(
      this.settings,
    );

    if (
      reconciliation.changed
      || didInitializeDeviceKey
      || didMigrateProviderSettings
      || didNormalizeModelVariants
      || didNormalizeProviderSelection
      || didNormalizePendingSessionInvalidations
    ) {
      await this.saveSettings();
    }

    const conversationsToSave = new Set([
      ...backfilledConversations,
      ...reconciliation.invalidatedConversations,
      ...pendingInvalidatedConversations,
    ]);
    for (const conv of conversationsToSave) {
      await this.storage.sessions.saveMetadata(
        this.storage.sessions.toSessionMetadata(conv)
      );
    }
    await this.completePendingSessionInvalidations(completedInvalidationGenerations);
    this.hasLoadedAllSessionMetadata = initialMetadataScan.complete;
    this.pendingSessionMetadataScan = deferRemainingMetadata;
  }

  private async loadRestoredSessionMetadata(targetState?: AppTabManagerState | null): Promise<SessionMetadata[]> {
    const tabState = targetState ?? this.lastKnownTabManagerState;
    const restoredConversationIds = Array.from(new Set(
      (tabState?.openTabs ?? [])
        .map(({ conversationId }) => conversationId)
        .filter((conversationId): conversationId is string => conversationId !== null),
    ));
    const metadata = await Promise.all(
      restoredConversationIds.map(id => this.storage.sessions.loadMetadata(id)),
    );
    return metadata.filter((item): item is SessionMetadata => item !== null);
  }

  private scheduleRemainingSessionMetadataLoad(): void {
    if (!this.pendingSessionMetadataScan || this.isUnloading) {
      return;
    }

    const schedule = (): void => {
      if (!this.pendingSessionMetadataScan || this.isUnloading) {
        return;
      }
      this.sessionMetadataLoadTimer = window.setTimeout(() => {
        this.sessionMetadataLoadTimer = null;
        this.startRemainingSessionMetadataLoad();
      }, 0);
    };

    if (typeof this.app.workspace.onLayoutReady === 'function') {
      this.app.workspace.onLayoutReady(schedule);
    } else {
      schedule();
    }
  }

  private startRemainingSessionMetadataLoad(): void {
    if (
      !this.pendingSessionMetadataScan
      || this.isUnloading
      || this.remainingSessionMetadataLoad
    ) {
      return;
    }

    this.pendingSessionMetadataScan = false;
    const load = StartupProfiler.runAsync(
      'session-metadata-background-load',
      () => this.loadRemainingSessionMetadata(),
    ).catch(() => {
      StartupProfiler.increment('session-metadata-background-failures');
    }).finally(() => {
      if (this.remainingSessionMetadataLoad === load) {
        this.remainingSessionMetadataLoad = null;
      }
    });
    this.remainingSessionMetadataLoad = load;
  }

  private async loadRemainingSessionMetadata(): Promise<void> {
    this.isLoadingRemainingSessionMetadata = true;
    try {
      const addedConversations: Conversation[] = [];
      const invalidatedConversations: Conversation[] = [];
      const publishBatch = (metadata: SessionMetadata[]): void => {
        if (this.isUnloading || metadata.length === 0) return;

        const shells = metadata.map(meta => this.createConversationMetadataShell(meta));
        const invalidatedShells = ProviderSettingsCoordinator.invalidateConversationSessions(
          shells,
          Array.from(this.pendingEnvironmentInvalidationGenerations.keys()),
        );
        const invalidatedIds = new Set(invalidatedShells.map(({ id }) => id));
        const added = this.conversationRepository.mergeMetadataConversations(shells);
        if (added.length === 0) return;

        addedConversations.push(...added);
        invalidatedConversations.push(
          ...added.filter(conversation => invalidatedIds.has(conversation.id)),
        );
        for (const view of this.getAllViews()) {
          view.notifyConversationListChanged();
        }
      };
      const scan = await this.storage.sessions.scanMetadata({ onBatch: publishBatch });
      if (this.isUnloading) {
        return;
      }

      const allMetadata = scan.metadata;
      StartupProfiler.recordCount('session-metadata-count', allMetadata.length);
      StartupProfiler.recordCount(
        'invalid-session-metadata-count',
        scan.invalidMetadataCount,
      );
      // Custom storage implementations may not support incremental publication yet.
      publishBatch(allMetadata);
      const currentAddedConversations = addedConversations.filter((conversation) => (
        this.conversationRepository.getCachedConversation(conversation.id) === conversation
      ));
      StartupProfiler.recordCount('background-session-metadata-count', currentAddedConversations.length);
      for (const conversation of invalidatedConversations) {
        if (this.conversationRepository.getCachedConversation(conversation.id) !== conversation) {
          continue;
        }
        await this.storage.sessions.saveMetadata(
          this.storage.sessions.toSessionMetadata(conversation),
        );
      }
      if (scan.complete) {
        this.hasLoadedAllSessionMetadata = true;
        if (!this.isUnloading) {
          await this.completePendingSessionInvalidations(
            this.getCompletablePendingSessionInvalidations(),
          );
        }
      }
    } finally {
      this.isLoadingRemainingSessionMetadata = false;
    }
  }

  private syncPendingSessionInvalidations(): boolean {
    const pending = readPendingProviderSessionInvalidations(this.settings);
    const changed = !hasSamePendingProviderSessionInvalidations(
      this.settings.pendingProviderSessionInvalidations,
      pending,
    );
    this.settings.pendingProviderSessionInvalidations =
      serializePendingProviderSessionInvalidations(pending);
    this.pendingEnvironmentInvalidationGenerations = pending;
    return changed;
  }

  private markPendingSessionInvalidations(
    settings: ClaudianPlusSettings,
    providerIds: ProviderId[],
  ): Map<ProviderId, number> {
    const pending = readPendingProviderSessionInvalidations(settings);
    const marked = new Map<ProviderId, number>();
    for (const providerId of new Set(providerIds)) {
      const previousGeneration = Math.max(
        pending.get(providerId) ?? 0,
        this.pendingEnvironmentInvalidationGenerations.get(providerId) ?? 0,
      );
      const generation = Math.max(Date.now(), previousGeneration + 1);
      pending.set(providerId, generation);
      this.pendingEnvironmentInvalidationGenerations.set(providerId, generation);
      marked.set(providerId, generation);
    }
    settings.pendingProviderSessionInvalidations =
      serializePendingProviderSessionInvalidations(pending);
    return marked;
  }

  private blockEnvironmentInvalidationCompletion(
    generations: ReadonlyMap<ProviderId, number>,
  ): void {
    for (const [providerId, generation] of generations) {
      this.blockedEnvironmentInvalidationGenerations.set(providerId, generation);
    }
  }

  private releaseEnvironmentInvalidationCompletion(
    generations: ReadonlyMap<ProviderId, number>,
  ): void {
    for (const [providerId, generation] of generations) {
      if (this.blockedEnvironmentInvalidationGenerations.get(providerId) === generation) {
        this.blockedEnvironmentInvalidationGenerations.delete(providerId);
      }
    }
  }

  private getCompletablePendingSessionInvalidations(): Map<ProviderId, number> {
    return new Map(Array.from(
      this.pendingEnvironmentInvalidationGenerations,
      ([providerId, generation]) => [providerId, generation] as const,
    ).filter(([providerId, generation]) => (
      this.blockedEnvironmentInvalidationGenerations.get(providerId) !== generation
    )));
  }

  private async completePendingSessionInvalidations(
    completedGenerations: ReadonlyMap<ProviderId, number>,
  ): Promise<void> {
    if (completedGenerations.size === 0) {
      return;
    }

    const removed = new Map<ProviderId, number>();
    try {
      await this.mutateSettingsConditionally((settings) => {
        const pending = readPendingProviderSessionInvalidations(settings);
        for (const [providerId, generation] of completedGenerations) {
          if (pending.get(providerId) === generation) {
            pending.delete(providerId);
            removed.set(providerId, generation);
          }
        }
        if (removed.size === 0) {
          return false;
        }
        settings.pendingProviderSessionInvalidations =
          serializePendingProviderSessionInvalidations(pending);
        return true;
      });
    } catch (error) {
      const pending = readPendingProviderSessionInvalidations(this.settings);
      for (const [providerId, generation] of removed) {
        if (this.pendingEnvironmentInvalidationGenerations.get(providerId) === generation) {
          pending.set(providerId, generation);
        }
      }
      this.settings.pendingProviderSessionInvalidations =
        serializePendingProviderSessionInvalidations(pending);
      throw error;
    }

    for (const [providerId, generation] of removed) {
      if (this.pendingEnvironmentInvalidationGenerations.get(providerId) === generation) {
        this.pendingEnvironmentInvalidationGenerations.delete(providerId);
      }
    }
  }

  private createConversationMetadataShell(meta: SessionMetadata): Conversation {
    return {
      id: meta.id,
      providerId: meta.providerId ?? DEFAULT_CHAT_PROVIDER_ID,
      title: meta.title,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
      lastResponseAt: meta.lastResponseAt,
      sessionId: meta.sessionId !== undefined ? meta.sessionId : meta.id,
      searchText: meta.searchText,
      selectedModel: meta.selectedModel,
      providerState: meta.providerState,
      messages: [],
      currentNote: meta.currentNote,
      externalContextPaths: meta.externalContextPaths,
      enabledMcpServers: meta.enabledMcpServers,
      usage: meta.usage,
      titleGenerationStatus: meta.titleGenerationStatus,
      resumeAtMessageId: meta.resumeAtMessageId,
      ...(meta.pinned ? { pinned: true } : {}),
      ...(meta.group?.trim() ? { group: meta.group.trim() } : {}),
    };
  }

  normalizeModelVariantSettings(): boolean {
    return ProviderSettingsCoordinator.normalizeAllModelVariants(
      this.settings,
    );
  }

  async saveSettings() {
    await this.settingsCoordinator.persistCurrent();
  }

  async mutateSettings(mutation: SettingsMutation<ClaudianPlusSettings>): Promise<void> {
    await this.settingsCoordinator.mutate(mutation);
  }

  async mutateSettingsConditionally(
    mutation: ConditionalSettingsMutation<ClaudianPlusSettings>,
  ): Promise<void> {
    await this.settingsCoordinator.mutateConditionally(mutation);
  }

  /** Updates and persists environment variables, restarting processes to apply changes. */
  async applyEnvironmentVariables(scope: EnvironmentScope, envText: string): Promise<void> {
    await this.applyEnvironmentVariablesBatch([{ scope, envText }]);
  }

  async applyEnvironmentVariablesBatch(
    updates: Array<{ scope: EnvironmentScope; envText: string }>,
  ): Promise<void> {
    const queuedUpdates = updates.map(update => ({ ...update }));
    const apply = this.environmentUpdateTail.then(
      () => this.applyEnvironmentVariablesBatchNow(queuedUpdates),
    );
    this.environmentUpdateTail = apply.catch(() => undefined);
    await apply;
  }

  private async applyEnvironmentVariablesBatchNow(
    updates: Array<{ scope: EnvironmentScope; envText: string }>,
  ): Promise<void> {
    const nextEnvironmentByScope = new Map<EnvironmentScope, string>();
    for (const update of updates) {
      nextEnvironmentByScope.set(update.scope, update.envText);
    }

    let affectedProviderIds: ProviderId[] = [];
    let changed = false;
    let invalidationGenerations = new Map<ProviderId, number>();
    await this.mutateSettings((settings) => {
      const settingsBag = settings as unknown as Record<string, unknown>;
      const changedScopes: EnvironmentScope[] = [];
      for (const [scope, envText] of nextEnvironmentByScope) {
        const currentValue = getScopedEnvironmentVariables(settingsBag, scope);
        if (currentValue !== envText) {
          changedScopes.push(scope);
        }
        setEnvironmentVariablesForScope(settingsBag, scope, envText);
      }
      affectedProviderIds = this.getAffectedEnvironmentProviders(changedScopes);
      ProviderSettingsCoordinator.handleEnvironmentChange(settingsBag, affectedProviderIds);
      const reconciliation = this.reconcileModelWithEnvironment(affectedProviderIds);
      changed = reconciliation.changed;
      invalidationGenerations = this.markPendingSessionInvalidations(
        settings,
        reconciliation.environmentChangedProviderIds,
      );
      this.blockEnvironmentInvalidationCompletion(invalidationGenerations);
    });

    if (affectedProviderIds.length === 0) {
      return;
    }

    const modelCatalogDiagnostics: string[] = [];
    for (const providerId of affectedProviderIds) {
      if (ProviderRegistry.isEnabled(providerId, this.settings)) {
        const result = await ProviderWorkspaceRegistry.refreshModelCatalog(providerId);
        if (result.diagnostics) {
          modelCatalogDiagnostics.push(
            `${ProviderRegistry.getProviderDisplayName(providerId)}: ${result.diagnostics}`,
          );
        }
        await ProviderWorkspaceRegistry.refreshAgentMentions(providerId);
      }
    }
    if (invalidationGenerations.size > 0) {
      const invalidatedProviderIds = new Set(invalidationGenerations.keys());
      const conversationsToPersist = this.conversationRepository.getAll().filter(
        conversation => invalidatedProviderIds.has(conversation.providerId),
      );
      for (const conv of conversationsToPersist) {
        if (this.conversationRepository.getCachedConversation(conv.id) !== conv) {
          continue;
        }
        await this.storage.sessions.saveMetadata(
          this.storage.sessions.toSessionMetadata(conv)
        );
      }
    }
    this.releaseEnvironmentInvalidationCompletion(invalidationGenerations);
    if (this.hasLoadedAllSessionMetadata && !this.isUnloading) {
      await this.completePendingSessionInvalidations(invalidationGenerations);
    }

    const openViews = this.getAllViews();
    let failedTabs = 0;
    for (const openView of openViews) {
      failedTabs += await this.restartEnvironmentAffectedRuntimes(
        openView,
        affectedProviderIds,
        changed,
      );
      openView.invalidateProviderCommandCaches(affectedProviderIds);
      openView.refreshModelSelector();
    }
    if (failedTabs > 0) {
      new Notice(`Environment changes applied, but ${failedTabs} affected tab(s) failed to restart.`);
    }

    const noticeText = changed
      ? 'Environment variables applied. Sessions will be rebuilt on next message.'
      : 'Environment variables applied.';
    new Notice(noticeText);
    if (modelCatalogDiagnostics.length > 0) {
      new Notice(`Model catalog refresh failed:\n${modelCatalogDiagnostics.join('\n')}`);
    }
  }

  private async restartEnvironmentAffectedRuntimes(
    view: ClaudianPlusView,
    affectedProviderIds: ProviderId[],
    resetSessions: boolean,
  ): Promise<number> {
    const tabManager = view.getTabManager();
    if (!tabManager) return 0;

    const affectedTabs = tabManager.getAllTabs().filter((tab) => (
      affectedProviderIds.includes(tab.providerId ?? DEFAULT_CHAT_PROVIDER_ID)
    ));
    const syncTabRuntimeState = (tab: (typeof affectedTabs)[number]): void => {
      if (!tab.service || !tab.serviceInitialized) return;

      const conversation = tab.conversationId
        ? this.getConversationSync(tab.conversationId)
        : null;
      const hasConversationContext = (conversation?.messages.length ?? 0) > 0;
      const externalContextPaths = tab.ui.externalContextSelector?.getExternalContexts()
        ?? (hasConversationContext
          ? conversation?.externalContextPaths ?? []
          : this.settings.persistentExternalContextPaths ?? []);

      tab.service.syncConversationState(conversation, externalContextPaths);
    };

    for (const tab of affectedTabs) {
      if (tab.state.isStreaming) {
        tab.controllers.inputController?.cancelStreaming();
      }
    }

    let failedTabs = 0;
    for (const tab of affectedTabs) {
      if (!tab.service || !tab.serviceInitialized) continue;
      try {
        syncTabRuntimeState(tab);
        if (resetSessions) {
          tab.service.resetSession();
          await tab.service.ensureReady();
        } else {
          await tab.service.ensureReady({ force: true });
        }
      } catch {
        failedTabs++;
      }
    }
    return failedTabs;
  }

  /** Returns the runtime environment variables (fixed at plugin load). */
  getActiveEnvironmentVariables(
    providerId: ProviderId = ProviderRegistry.resolveSettingsProviderId(
      this.settings,
    ),
  ): string {
    return getRuntimeEnvironmentText(
      this.settings,
      providerId,
    );
  }

  getEnvironmentVariablesForScope(scope: EnvironmentScope): string {
    return getScopedEnvironmentVariables(
      this.settings,
      scope,
    );
  }

  async getResolvedProviderCliPath(
    providerId: ProviderId,
    context?: ProviderCliResolutionContext,
  ): Promise<string | null> {
    await ProviderWorkspaceRegistry.ensureInitialized(this.providerHost, providerId, 'cli-resolution');
    const cliResolver = ProviderWorkspaceRegistry.getCliResolver(providerId);
    if (!cliResolver) {
      return null;
    }

    return cliResolver.resolveFromSettings(this.settings, context);
  }

  /**
   * Response-format instructions for providers with no system-prompt slot.
   *
   * ChatGPT's "intelligent UI" behaviour is trained into the model; providers
   * wired here are not, so the judgement has to travel with each turn.
   */
  async getResponseFormatInjectionText(): Promise<string | null> {
    return resolveGenerativeUiInstruction(
      this.settings.generativeUiEnabled !== false,
      this.settings.uiInsertToNoteEnabled === true,
    );
  }

  /** Get or create the vault-native three-file ConstitutionStore (`Agent/SOUL.md`, `RULES.md`, `MEMORY.md`). */
  getConstitutionStore(): ConstitutionStore {
    const folder = this.settings.constitutionFolder ?? DEFAULT_CONSTITUTION_FOLDER;
    if (!this._constitutionStore || this._constitutionStoreFolder !== folder) {
      this._constitutionStore = new ConstitutionStore(new VaultFileAdapter(this.app), folder);
      this._constitutionStoreFolder = folder;
    }
    return this._constitutionStore;
  }

  /** Get serialized `<agent_constitution>` snapshot for session-level or first-turn injection. */
  async getConstitutionInjectionText(): Promise<string | null> {
    if (this.settings.constitutionEnabled === false) {
      return null;
    }

    try {
      const snapshot = await this.getConstitutionStore().readSnapshot({
        memoryMaxLines: this.settings.memoryMaxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES,
      });
      if (!snapshot.hasContent) {
        return null;
      }
      return buildConstitutionBlock(snapshot, {
        includeMemory: snapshot.memory.exists,
      });
    } catch {
      return null;
    }
  }

  /** Get or create the GlobalMemoryStore (~/.claudian-plus/MEMORY.md). */
  getGlobalMemoryStore(): GlobalMemoryStore {
    this._globalMemoryStore ??= new GlobalMemoryStore();
    return this._globalMemoryStore;
  }

  /** Get the global memory directive and snapshot for per-turn prompt injection. */
  async getMemoryInjectionText(): Promise<string | null> {
    if (!this.settings.memoryEnabled) {
      return null;
    }

    try {
      if (this.settings.constitutionEnabled !== false) {
        const constitutionPaths = this.getConstitutionStore().getPaths();
        const vaultAdapter = new VaultFileAdapter(this.app);
        if (await vaultAdapter.exists(constitutionPaths.memoryPath)) {
          const constitutionMemory = await vaultAdapter.read(constitutionPaths.memoryPath);
          if (shouldConstitutionShadowGlobalMemory(true, constitutionMemory)) {
            return null;
          }
        }
      }
      const maxLines = this.settings.memoryMaxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES;
      const snapshot = await this.getGlobalMemoryStore().readForPrompt({
        maxLines,
        maxChars: DEFAULT_GLOBAL_MEMORY_MAX_CHARS,
      });
      return buildGlobalMemoryInjection(snapshot, maxLines);
    } catch {
      return null;
    }
  }

  private runtimeStateStore: RuntimeStateStore | null = null;

  /** Synchronous UI state (onboarding flag, device key) persisted with settings. */
  getRuntimeStateStore(): RuntimeStateStore {
    this.runtimeStateStore ??= createRuntimeStateStore(
      () => this.settings,
      () => { void this.saveSettings(); },
    );
    return this.runtimeStateStore;
  }

  /**
   * Get or create the shared gate for automatic background requests: the
   * saving-mode policy plus one daily request budget shared by titles.
   * The per-day count is persisted through settings so it survives a plugin restart.
   */
  getAuxiliaryRequestGate(): AuxiliaryRequestGate {
    if (!this._auxiliaryRequestGate) {
      this._auxiliaryRequestGate = new AuxiliaryRequestGate({
        resolveSavingMode: () => resolveAuxiliarySavingMode(this.settings.auxiliarySavingMode),
        resolveDailyLimit: () => {
          const limit = this.settings.backgroundRequestDailyLimit;
          return typeof limit === 'number' && Number.isFinite(limit) && limit > 0
            ? Math.floor(limit)
            : null;
        },
        initialUsage: this.settings.backgroundRequestUsage,
        onUsageChanged: (usage) => {
          this.settings.backgroundRequestUsage = usage;
          this.scheduleBackgroundUsageSave();
        },
      });
    }
    return this._auxiliaryRequestGate;
  }

  private scheduleBackgroundUsageSave(): void {
    if (this.isUnloading) {
      this.hasPendingUsageSave = false;
      void this.saveSettings().catch(() => undefined);
      return;
    }
    this.hasPendingUsageSave = true;
    if (this.backgroundUsageSaveTimer !== null) {
      return;
    }
    this.backgroundUsageSaveTimer = window.setTimeout(() => {
      this.backgroundUsageSaveTimer = null;
      if (!this.hasPendingUsageSave) return;
      this.hasPendingUsageSave = false;
      void this.saveSettings().catch(() => undefined);
    }, 5000);
  }

  /** Provider + model + active note path of the active chat tab, or null when the view is closed. */
  getActiveChatContext(): { providerId: ProviderId; model: string | null; activeFilePath?: string } | null {
    const tab = this.getView()?.getActiveTab();
    const activeFile = this.app.workspace.getActiveFile();
    if (!tab) {
      return null;
    }
    return {
      providerId: tab.providerId,
      model: tab.service?.getAuxiliaryModel?.() ?? null,
      activeFilePath: activeFile?.path,
    };
  }

  /** Notify once when old-plugin data is still present so nothing is silently dropped. */
  private async checkLegacyDataPresence(): Promise<void> {
    try {
      const adapter = this.storage.getAdapter();
      await cleanupLegacyLoopbackObsidianMcp(adapter).catch(() => false);
      const legacyFiles = await adapter.listFilesRecursive('.claudian');
      if (legacyFiles.length > 0) {
        new Notice('Detected legacy .claudian data. It is archived to .claudian-plus/archived-legacy/ and never deleted automatically.');
      }
    } catch {
      // The notice is optional and must not disturb startup.
    }
  }

  private reconcileModelWithEnvironment(
    providerIds: ProviderId[] = ProviderRegistry.getRegisteredProviderIds(),
  ): SettingsReconciliationResult {
    return ProviderSettingsCoordinator.reconcileProviders(
      this.settings,
      this.conversationRepository.getAll(),
      providerIds,
    );
  }

  private getAffectedEnvironmentProviders(scopes: EnvironmentScope[]): ProviderId[] {
    const registeredProviderIds = new Set(ProviderRegistry.getRegisteredProviderIds());
    const affectedProviderIds = new Set<ProviderId>();

    for (const scope of scopes) {
      if (scope === 'shared') {
        for (const providerId of registeredProviderIds) {
          affectedProviderIds.add(providerId);
        }
        continue;
      }

      const providerId = scope.slice('provider:'.length);
      if (registeredProviderIds.has(providerId)) {
        affectedProviderIds.add(providerId);
      }
    }

    return Array.from(affectedProviderIds);
  }

  async createConversation(options?: {
    providerId?: ProviderId;
    sessionId?: string;
    selectedModel?: string;
  }): Promise<Conversation> {
    return this.conversationRepository.create(options);
  }

  async switchConversation(id: string): Promise<Conversation | null> {
    return this.conversationRepository.switchTo(id);
  }

  async deleteConversation(
    id: string,
    options: { deleteProviderSession?: boolean } = {},
  ): Promise<void> {
    await this.conversationRepository.delete(id, options);
  }

  private async resetDeletedConversationTabs(id: string): Promise<void> {
    for (const view of this.getAllViews()) {
      const tabManager = view.getTabManager();
      if (!tabManager) continue;

      for (const tab of tabManager.getAllTabs()) {
        if (tab.conversationId === id) {
          tab.controllers.inputController?.cancelStreaming();
          await tab.controllers.conversationController?.createNew({ force: true });
        }
      }
    }
  }

  async handleMissingProviderSession(
    id: string,
    missingProviderSessionId?: string,
  ): Promise<'deleted' | 'reset' | 'preserved' | 'not_found'> {
    return this.conversationRepository.handleMissingProviderSession(id, missingProviderSessionId);
  }

  async renameConversation(id: string, title: string): Promise<void> {
    await this.conversationRepository.rename(id, title);
  }

  async updateConversation(id: string, updates: Partial<Conversation>): Promise<void> {
    await this.conversationRepository.update(id, updates);
  }

  async getConversationById(id: string): Promise<Conversation | null> {
    return this.conversationRepository.getById(id);
  }

  async loadSessionMetadata(id: string): Promise<SessionMetadata | null> {
    return this.storage.sessions.loadMetadata(id);
  }

  async saveSessionMetadata(metadata: SessionMetadata): Promise<void> {
    await this.storage.sessions.saveMetadata(metadata);
  }

  getCachedConversation(id: string): Conversation | null {
    return this.conversationRepository.getCachedConversation(id);
  }

  getConversationSync(id: string): Conversation | null {
    return this.conversationRepository.getSync(id);
  }

  findEmptyConversation(): Conversation | null {
    return this.conversationRepository.findEmpty();
  }

  getConversationList(): ConversationMeta[] {
    return this.conversationRepository.list();
  }

  async ensureConversationSearchIndex(ids: string[]): Promise<void> {
    await this.conversationRepository.ensureSearchIndex(ids);
  }

  async persistTabManagerState(state: AppTabManagerState): Promise<void> {
    this.lastKnownTabManagerState = state;
    await this.storage.setTabManagerState(state);
  }

  getView(): ClaudianPlusView | null {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLAUDIAN_PLUS);
    return leaves.map(leaf => leaf.view).find(isClaudianPlusView) ?? null;
  }

  getAllViews(): ClaudianPlusView[] {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLAUDIAN_PLUS);
    return leaves.map(leaf => leaf.view).filter(isClaudianPlusView);
  }

  async notifyAgentSkillsChanged(): Promise<void> {
    this.agentSkillRegistry?.invalidate();
    const providerIds = ProviderRegistry.getRegisteredProviderIds().filter(providerId => (
      ProviderRegistry.getCapabilities(providerId).supportsSharedAgentSkills === true
    ));
    for (const view of this.getAllViews()) {
      view.invalidateProviderCommandCaches(providerIds);
    }
  }

  getComposerEnhancement(): ComposerEnhancement | null {
    return new LivePreviewComposerEnhancement();
  }

  getAgentSkillRepository(): AgentSkillRepository {
    if (!this.agentSkillRepository) {
      this.agentSkillRepository = new AgentSkillRepository(
        this.storage.getAdapter(),
        new HomeFileAdapter(),
      );
    }
    return this.agentSkillRepository;
  }

  getAgentSkillRegistry(): AgentSkillRegistry {
    if (!this.agentSkillRegistry) {
      this.agentSkillRegistry = createAgentSkillRegistry(
        this.storage.getAdapter(),
        new HomeFileAdapter(),
      );
    }
    return this.agentSkillRegistry;
  }

  findConversationAcrossViews(conversationId: string): { view: ClaudianPlusView; tabId: string } | null {
    for (const view of this.getAllViews()) {
      const tabManager = view.getTabManager();
      if (!tabManager) continue;

      const tabs = tabManager.getAllTabs();
      for (const tab of tabs) {
        if (tab.conversationId === conversationId) {
          return { view, tabId: tab.id };
        }
      }
    }
    return null;
  }

  private getLastKnownOpenTabCount(): number {
    return this.lastKnownTabManagerState?.openTabs.length ?? 0;
  }

  private getMaxTabsLimit(): number {
    const maxTabs = this.settings.maxTabs ?? 3;
    return Math.max(3, Math.min(10, maxTabs));
  }

}
