import { Menu, setIcon } from 'obsidian';

import type { TitleGenerationService } from '../../../core/providers/types';
import type { ChatRuntime } from '../../../core/runtime/ChatRuntime';
import type { ChatRewindMode } from '../../../core/runtime/types';
import type { Conversation } from '../../../core/types';
import { localeText, t } from '../../../i18n/i18n';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { confirm } from '../../../shared/modals/ConfirmModal';
import { extractUserDisplayContent } from '../../../utils/context';
import { formatConversationTimestamp } from '../../../utils/date';
import type { FeatureAppHost } from '../../FeatureAppHost';
import type { MessageRenderer } from '../rendering/MessageRenderer';
import { cleanupThinkingBlock } from '../rendering/ThinkingBlockRenderer';
import type { UiStatePersistenceController } from '../rendering/ui/uiStatePersistence';
import { findRewindContext } from '../rewind';
import type { SubagentManager } from '../services/SubagentManager';
import type { ChatState } from '../state/ChatState';
import type { FileContextManager } from '../ui/FileContext';
import type { ImageContextManager } from '../ui/ImageContext';
import type { ExternalContextSelector, McpServerSelector } from '../ui/InputToolbar';
import type { StatusPanel } from '../ui/StatusPanel';

function runConversationAction(action: () => Promise<void>, failureMessage: string): void {
  void action().catch(() => {
    feedbackBus.retryable('conversation.action.failed', failureMessage, action);
  });
}

const DEFAULT_HISTORY_PAGE_SIZE = 100;

export interface ConversationCallbacks {
  onNewConversation?: () => void;
  onConversationLoaded?: () => void;
  onConversationSwitched?: () => void;
}

export interface ConversationControllerDeps {
  plugin: FeatureAppHost;
  state: ChatState;
  renderer: MessageRenderer;
  subagentManager: SubagentManager;
  getHistoryDropdown: () => HTMLElement | null;
  getWelcomeEl: () => HTMLElement | null;
  setWelcomeEl: (el: HTMLElement | null) => void;
  getMessagesEl: () => HTMLElement;
  getInputEl: () => HTMLTextAreaElement;
  getFileContextManager: () => FileContextManager | null;
  getImageContextManager: () => ImageContextManager | null;
  getMcpServerSelector: () => McpServerSelector | null;
  getExternalContextSelector: () => ExternalContextSelector | null;
  clearQueuedMessage: () => void;
  getTitleGenerationService: () => TitleGenerationService | null;
  getStatusPanel: () => StatusPanel | null;
  /** Notifies the live-preview composer that the conversation was reset (input cleared). */
  onConversationReset?: () => void;
  getAgentService?: () => ChatRuntime | null;
  getSelectedModel?: () => string | null;
  ensureServiceForConversation?: (conversation: Conversation | null) => Promise<void>;
  dismissPendingInlinePrompts?: () => void;
  awaitBackgroundWork?: () => Promise<void>;
  /** True once the owning tab has begun teardown. */
  isDisposed?: () => boolean;
  /** Persists generated-UI widget state across conversation switches and reloads. */
  uiStatePersistence?: UiStatePersistenceController;
}

type SaveOptions = {
  resumeAtMessageId?: string;
  resetProviderSession?: boolean;
};

export type HistoryConversationOpenState = 'closed' | 'open' | 'current';

export type HistoryConversationStatus = {
  openState: HistoryConversationOpenState;
  isRunning: boolean;
  location?: 'current-view' | 'other-view';
  tabIndex?: number;
};

type HistoryRenderOptions = {
  onSelectConversation: (id: string) => Promise<void>;
  onOpenConversationInNewTab?: (id: string, activate?: boolean) => Promise<void>;
  getConversationOpenState?: (id: string) => HistoryConversationOpenState;
  getConversationStatus?: (id: string) => HistoryConversationStatus;
  onRerender: () => void;
  signal?: AbortSignal;
  pageSize?: number;
  visibleCount?: number;
  searchQuery?: string;
};

export class ConversationController {
  private deps: ConversationControllerDeps;
  private callbacks: ConversationCallbacks;
  private historySearchQuery = '';
  private historySearchIndexedIds = new Set<string>();
  private historySearchIndexingPromise: Promise<void> | null = null;
  private historySearchRefresh: { onRerender: () => void; signal?: AbortSignal } | null = null;
  private historyDropdownViews = new WeakMap<
    HTMLElement,
    {
      header: HTMLElement;
      input: HTMLInputElement;
      list: HTMLElement;
      options: HistoryRenderOptions;
    }
  >();
  private saveTail: Promise<void> | null = null;

  constructor(deps: ConversationControllerDeps, callbacks: ConversationCallbacks = {}) {
    this.deps = deps;
    this.callbacks = callbacks;
  }

  private getAgentService(): ChatRuntime | null {
    return this.deps.getAgentService?.() ?? null;
  }

  // ============================================
  // Conversation Lifecycle
  // ============================================

  /**
   * Resets to entry point state (New Chat).
   *
   * Entry point is a blank UI state - no conversation is created until the
   * first message is sent. This prevents empty conversations cluttering history.
   */
  async createNew(options: { force?: boolean } = {}): Promise<void> {
    const { plugin, state, subagentManager, renderer } = this.deps;
    const force = !!options.force;
    if (state.isStreaming && !force) return;
    if (state.isCreatingConversation) return;
    if (state.isSwitchingConversation) return;

    // Set flag to block message sending during reset
    state.isCreatingConversation = true;

    try {
      this.deps.dismissPendingInlinePrompts?.();

      if (force && state.isStreaming) {
        state.cancelRequested = true;
        state.bumpStreamGeneration();
        this.getAgentService()?.cancel();
      }

      if (this.deps.awaitBackgroundWork) {
        await this.deps.awaitBackgroundWork();
      }

      subagentManager.orphanAllActive();

      // Persist terminalized background tasks before clearing their runtime state.
      if (state.currentConversationId && state.messages.length > 0) {
        await this.save();
      }

      subagentManager.clear();

      // Clear streaming state and related DOM references
      cleanupThinkingBlock(state.currentThinkingState);
      state.currentContentEl = null;
      state.currentTextEl = null;
      state.currentTextContent = '';
      state.currentThinkingState = null;
      state.toolCallElements.clear();
      state.writeEditStates.clear();
      state.isStreaming = false;

      // Reset to entry point state - no conversation created yet
      this.resetToEntryPointState();

      // Let the renderer replace the prior welcome surface. This is important
      // for the interactive cube, which owns animation and WebGL resources.
      const welcomeEl = renderer.renderMessages([], () => this.getGreeting());
      this.deps.setWelcomeEl(welcomeEl);

      // Remount StatusPanel to restore state for new conversation
      this.deps.getStatusPanel()?.remount();

      this.deps.getInputEl().value = '';
      this.deps.onConversationReset?.();

      const fileCtx = this.deps.getFileContextManager();
      fileCtx?.resetForNewConversation();
      fileCtx?.autoAttachActiveFile();

      this.deps.getImageContextManager()?.clearImages();
      this.deps.getMcpServerSelector()?.clearEnabled();
      // Pass current settings to ensure we have the most up-to-date persistent paths
      this.deps.getExternalContextSelector()?.clearExternalContexts(
        plugin.settings.persistentExternalContextPaths || []
      );
      this.deps.clearQueuedMessage();

      this.callbacks.onNewConversation?.();
    } finally {
      state.isCreatingConversation = false;
    }
  }

  /**
   * Loads the current tab conversation, or starts at entry point if none.
   *
   * Entry point (no conversation) shows welcome screen without
   * creating a conversation. Conversation is created lazily on first message.
   */
  async loadActive(): Promise<void> {
    const { plugin, state, renderer } = this.deps;

    const conversationId = state.currentConversationId;
    const conversation = conversationId ? await plugin.getConversationById(conversationId) : null;

    // No active conversation - start at entry point
    if (!conversation) {
      this.resetToEntryPointState();

      const fileCtx = this.deps.getFileContextManager();
      fileCtx?.resetForNewConversation();
      fileCtx?.autoAttachActiveFile();

      // Initialize external contexts with persistent paths from settings
      this.deps.getExternalContextSelector()?.clearExternalContexts(
        plugin.settings.persistentExternalContextPaths || []
      );

      this.deps.getMcpServerSelector()?.clearEnabled();

      const welcomeEl = renderer.renderMessages(
        [],
        () => this.getGreeting()
      );
      this.deps.setWelcomeEl(welcomeEl);
      this.updateWelcomeVisibility();

      this.callbacks.onConversationLoaded?.();
      return;
    }

    await this.deps.ensureServiceForConversation?.(conversation);
    this.restoreConversation(conversation, { autoAttachFile: true });
    this.updateWelcomeVisibility();

    this.callbacks.onConversationLoaded?.();
  }

  /** Resets chat state to the entry point (no active conversation). */
  private resetToEntryPointState(): void {
    const { plugin, state } = this.deps;

    this.deps.uiStatePersistence?.deactivate();
    state.currentConversationId = null;
    state.clearMessages();
    state.usage = null;
    state.currentTodos = null;
    state.pendingNewSessionPlan = null;
    state.planFilePath = null;
    state.prePlanPermissionMode = null;
    state.autoScrollEnabled = plugin.settings.enableAutoScroll ?? true;
    state.hasPendingConversationSave = false;
    state.setReadingMode(false);

    // Reset agent service session (no session ID for entry point).
    // Pass persistent paths to prevent stale external contexts.
    this.getAgentService()?.syncConversationState(
      null,
      plugin.settings.persistentExternalContextPaths || []
    );
  }

  /** Switches to a different conversation. */
  async switchTo(id: string): Promise<void> {
    const { plugin, state, subagentManager } = this.deps;

    if (this.deps.isDisposed?.()) return;
    if (id === state.currentConversationId) return;
    if (state.isStreaming) return;
    if (state.isSwitchingConversation) return;
    if (state.isCreatingConversation) return;

    state.isSwitchingConversation = true;

    try {
      this.deps.dismissPendingInlinePrompts?.();
      if (this.deps.awaitBackgroundWork) {
        await this.deps.awaitBackgroundWork();
      }
      if (this.deps.isDisposed?.()) return;
      subagentManager.orphanAllActive();
      await this.save();
      if (this.deps.isDisposed?.()) return;

      subagentManager.clear();

      const conversation = await plugin.switchConversation(id);
      if (!conversation || this.deps.isDisposed?.()) {
        return;
      }

      await this.deps.ensureServiceForConversation?.(conversation);
      if (this.deps.isDisposed?.()) return;

      this.deps.getInputEl().value = '';
      this.deps.onConversationReset?.();
      this.deps.clearQueuedMessage();

      this.restoreConversation(conversation);

      this.deps.getHistoryDropdown()?.removeClass('visible');
      this.updateWelcomeVisibility();

      this.callbacks.onConversationSwitched?.();
    } finally {
      state.isSwitchingConversation = false;
    }
  }

  async rewind(
    userMessageId: string,
    mode: ChatRewindMode = 'code-and-conversation',
  ): Promise<void> {
    const { plugin, state, renderer } = this.deps;

    const agentServiceForCheck = this.getAgentService();
    if (agentServiceForCheck && !agentServiceForCheck.getCapabilities().supportsRewind) {
      feedbackBus.blocked('rewind.unsupported', t('chat.rewind.failed', { error: 'Rewind is not supported by this provider.' }));
      return;
    }

    if (state.isStreaming) {
      feedbackBus.info('rewind.unavailable.streaming', t('chat.rewind.unavailableStreaming'));
      return;
    }

    const msgs = state.messages;
    const userIdx = msgs.findIndex(m => m.id === userMessageId);
    if (userIdx === -1) {
      feedbackBus.blocked('rewind.unavailable.notFound', t('chat.rewind.failed', { error: 'Message not found' }));
      return;
    }
    const userMsg = msgs[userIdx];
    if (!userMsg.userMessageId) {
      feedbackBus.blocked('rewind.unavailable.noUuid', t('chat.rewind.unavailableNoUuid'));
      return;
    }

    const rewindCtx = findRewindContext(msgs, userIdx);
    if (!rewindCtx.hasResponse) {
      feedbackBus.blocked('rewind.unavailable.noUuid', t('chat.rewind.unavailableNoUuid'));
      return;
    }
    const prevAssistantUuid = rewindCtx.prevAssistantUuid;

    const confirmed = await confirm(
      plugin.app,
      mode === 'conversation'
        ? t('chat.rewind.confirmMessageConversationOnly')
        : t('chat.rewind.confirmMessage'),
      t('chat.rewind.confirmButton')
    );
    if (!confirmed) return;

    if (state.isStreaming) {
      feedbackBus.info('rewind.unavailable.streaming', t('chat.rewind.unavailableStreaming'));
      return;
    }

    const agentService = this.getAgentService();
    if (!agentService) {
      feedbackBus.blocked('rewind.unavailable.noAgent', t('chat.rewind.failed', { error: 'Agent service not available' }));
      return;
    }

    let result;
    try {
      result = await agentService.rewind(userMsg.userMessageId, prevAssistantUuid, mode);
    } catch (e) {
      feedbackBus.retryable('rewind.failed', t('chat.rewind.failed', { error: e instanceof Error ? e.message : 'Unknown error' }), () => { void agentService.rewind(userMsg.userMessageId as string, prevAssistantUuid, mode); });
      return;
    }
    if (!result.canRewind) {
      feedbackBus.blocked('rewind.refused', t('chat.rewind.cannot', { error: result.error ?? 'Unknown error' }));
      return;
    }

    state.truncateAt(userMessageId);

    const inputEl = this.deps.getInputEl();
    inputEl.value = userMsg.content;
    if (typeof inputEl.dispatchEvent === 'function' && typeof Event === 'function') {
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
    }
    inputEl.focus();

    const welcomeEl = renderer.renderMessages(state.messages, () => this.getGreeting());
    this.deps.setWelcomeEl(welcomeEl);
    this.updateWelcomeVisibility();

    const filesChanged = result.filesChanged?.length ?? 0;
    let saveError: string | null = null;
    try {
      await this.save(false, {
        resumeAtMessageId: prevAssistantUuid,
        resetProviderSession: !prevAssistantUuid,
      });
    } catch (e) {
      saveError = e instanceof Error ? e.message : 'Failed to save';
    }

    if (saveError) {
      feedbackBus.blocked(
        'rewind.save.failed',
        mode === 'conversation'
          ? t('chat.rewind.noticeConversationOnlySaveFailed', { error: saveError })
          : t('chat.rewind.noticeSaveFailed', { count: String(filesChanged), error: saveError })
      );
      return;
    }

    feedbackBus.success(
      'rewind.done',
      mode === 'conversation'
        ? t('chat.rewind.noticeConversationOnly')
        : t('chat.rewind.notice', { count: String(filesChanged) })
    );
  }

  /**
   * Saves the current conversation.
   *
   * If we're at an entry point (no conversation yet) and have messages,
   * creates a new conversation first (lazy creation).
   *
   * For native sessions (new conversations with sessionId from SDK),
   * only metadata is saved - the SDK handles message persistence.
   */
  save(updateLastResponse = false, options?: SaveOptions): Promise<void> {
    const previousSave = this.saveTail;
    // Start the first save immediately so UI actions that await it retain their
    // existing timing. Only overlapping saves wait their turn.
    const save = previousSave
      ? previousSave.catch(() => undefined).then(() => this.saveNow(updateLastResponse, options))
      : this.saveNow(updateLastResponse, options);
    const tail = save.catch(() => undefined);
    this.saveTail = tail;
    void save.finally(() => {
      if (this.saveTail === tail) {
        this.saveTail = null;
      }
    }).catch(() => undefined);
    return save;
  }

  private async saveNow(updateLastResponse: boolean, options?: SaveOptions): Promise<void> {
    const { plugin, state } = this.deps;

    // Entry point with no messages - nothing to save
    if (!state.currentConversationId && state.messages.length === 0) {
      return;
    }

    const agentService = this.getAgentService();
    const sessionInvalidated = agentService?.consumeSessionInvalidation?.() ?? false;

    // Entry point with messages - create conversation lazily
    // New conversations always use SDK-native storage.
    if (!state.currentConversationId && state.messages.length > 0) {
      const initialSessionId = agentService?.getSessionId() ?? undefined;
      const selectedModel = this.deps.getSelectedModel?.() ?? undefined;
      const conversation = await plugin.createConversation({
        providerId: agentService?.providerId,
        sessionId: initialSessionId,
        ...(selectedModel ? { selectedModel } : {}),
      });
      state.currentConversationId = conversation.id;
      // Widgets rendered before the lazy creation claimed no owner; from here
      // on re-renders claim this conversation so their state persists.
      this.deps.uiStatePersistence?.activate(conversation.id);
    }

    const fileCtx = this.deps.getFileContextManager();
    const currentNote = fileCtx?.getCurrentNotePath() || undefined;
    const externalContextSelector = this.deps.getExternalContextSelector();
    const externalContextPaths = externalContextSelector?.getExternalContexts() ?? [];
    const mcpServerSelector = this.deps.getMcpServerSelector();
    const enabledMcpServers = mcpServerSelector ? Array.from(mcpServerSelector.getEnabledServers()) : [];

    const conversation = plugin.getConversationSync(state.currentConversationId!);

    const { updates: sessionUpdates } = agentService && !options?.resetProviderSession
      ? agentService.buildSessionUpdates({ conversation, sessionInvalidated })
      : { updates: {} };

    const updates: Partial<Conversation> = {
      ...sessionUpdates,
      messages: state.messages,
      currentNote: currentNote,
      externalContextPaths: externalContextPaths.length > 0 ? externalContextPaths : undefined,
      usage: state.usage ?? undefined,
      enabledMcpServers: enabledMcpServers.length > 0 ? enabledMcpServers : undefined,
      readingMode: state.getReadingMode(),
    };

    if (updateLastResponse) {
      updates.lastResponseAt = Date.now();
    }

    if (options) {
      updates.resumeAtMessageId = options.resumeAtMessageId;
      if (options.resetProviderSession) {
        updates.sessionId = null;
        updates.providerState = undefined;
      }
    }

    await plugin.updateConversation(state.currentConversationId!, updates);
    state.hasPendingConversationSave = false;
  }

  /**
   * Shared logic for restoring a conversation into the current tab.
   * Used by both loadActive() and switchTo() to avoid duplication.
   */
  private restoreConversation(
    conversation: Conversation,
    options?: { autoAttachFile?: boolean }
  ): void {
    const { plugin, state, renderer } = this.deps;

    this.deps.uiStatePersistence?.activate(conversation.id);
    state.currentConversationId = conversation.id;
    state.messages = [...conversation.messages];
    state.usage = conversation.usage ?? null;
    state.autoScrollEnabled = plugin.settings.enableAutoScroll ?? true;
    state.hasPendingConversationSave = false;
    state.setReadingMode(conversation.readingMode ?? false);

    // Clear status panels (auto-hide: panels reappear when agent creates new todos)
    state.currentTodos = null;

    const hasMessages = state.messages.length > 0;

    // Determine external context paths for this session
    // Empty session: use persistent paths; session with messages: use saved paths
    const externalContextPaths = hasMessages
      ? conversation.externalContextPaths || []
      : plugin.settings.persistentExternalContextPaths || [];

    this.getAgentService()?.syncConversationState(conversation, externalContextPaths);

    const fileCtx = this.deps.getFileContextManager();
    fileCtx?.resetForLoadedConversation(hasMessages);

    if (conversation.currentNote) {
      fileCtx?.setCurrentNote(conversation.currentNote);
    } else if (!hasMessages && options?.autoAttachFile) {
      fileCtx?.autoAttachActiveFile();
    }

    this.restoreExternalContextPaths(conversation.externalContextPaths, !hasMessages);

    const mcpServerSelector = this.deps.getMcpServerSelector();
    if (conversation.enabledMcpServers && conversation.enabledMcpServers.length > 0) {
      mcpServerSelector?.setEnabledServers(conversation.enabledMcpServers);
    } else {
      mcpServerSelector?.clearEnabled();
    }

    const welcomeEl = renderer.renderMessages(
      state.messages,
      () => this.getGreeting()
    );
    this.deps.setWelcomeEl(welcomeEl);
  }

  /**
   * Restores external context paths based on session state.
   * New or empty sessions get current persistent paths from settings.
   * Sessions with messages restore exactly what was saved.
   */
  private restoreExternalContextPaths(
    savedPaths: string[] | undefined,
    isEmptySession: boolean
  ): void {
    const { plugin } = this.deps;
    const externalContextSelector = this.deps.getExternalContextSelector();
    if (!externalContextSelector) {
      return;
    }

    if (isEmptySession) {
      // Empty session: use current persistent paths from settings
      externalContextSelector.clearExternalContexts(
        plugin.settings.persistentExternalContextPaths || []
      );
    } else {
      // Session with messages: restore exactly what was saved
      externalContextSelector.setExternalContexts(savedPaths || []);
    }
  }

  // ============================================
  // History Dropdown
  // ============================================

  toggleHistoryDropdown(): void {
    const dropdown = this.deps.getHistoryDropdown();
    if (!dropdown) return;

    const isVisible = dropdown.hasClass('visible');
    if (isVisible) {
      dropdown.removeClass('visible');
    } else {
      this.updateHistoryDropdown();
      dropdown.addClass('visible');
    }
  }

  updateHistoryDropdown(): void {
    const dropdown = this.deps.getHistoryDropdown();
    if (!dropdown) return;

    this.renderHistoryItems(dropdown, {
      onSelectConversation: (id) => this.switchTo(id),
      onRerender: () => this.updateHistoryDropdown(),
      searchQuery: this.historySearchQuery,
    });
  }

  /**
   * Renders history dropdown items to a container.
   * Shared implementation for updateHistoryDropdown() and renderHistoryDropdown().
   */

  /** Opens a history conversation in a new tab, showing a notice on failure. */
  private openConversationInNewTab(
    options: HistoryRenderOptions,
    conversationId: string,
    activate: boolean,
  ): void {
    runConversationAction(
      () => this.runHistoryAction(
        () => options.onOpenConversationInNewTab?.(conversationId, activate),
        'Failed to load conversation',
      ),
      'Failed to load conversation',
    );
  }
  private renderHistoryItems(
    container: HTMLElement,
    options: HistoryRenderOptions
  ): void {
    if (options.signal?.aborted) return;

    const existing = this.historyDropdownViews.get(container);
    const nextQuery = options.searchQuery ?? this.historySearchQuery;

    if (
      existing
      && container.children[0] === existing.header
      && container.children[1] === existing.list
    ) {
      existing.options = options;
      if (existing.input.value !== nextQuery) {
        existing.input.value = nextQuery;
      }
      this.renderHistoryListContent(container, existing.list, options);
      return;
    }

    container.empty();

    const dropdownHeader = container.createDiv({ cls: 'claudian-plus-history-header' });
    dropdownHeader.createSpan({ text: 'Conversations' });
    const searchInput = dropdownHeader.createEl('input', {
      cls: 'claudian-plus-history-search',
      type: 'search',
      placeholder: 'Search title or conversation text',
      value: nextQuery,
      attr: { 'aria-label': 'Search conversations' },
    });
    const list = container.createDiv({ cls: 'claudian-plus-history-list' });

    const viewEntry = {
      header: dropdownHeader,
      input: searchInput,
      list,
      options,
    };
    this.historyDropdownViews.set(container, viewEntry);

    searchInput.addEventListener('input', () => {
      const query = searchInput.value;
      this.historySearchQuery = query;
      const latestOptions = viewEntry.options;
      viewEntry.options = {
        ...latestOptions,
        searchQuery: query,
        visibleCount: latestOptions.pageSize,
      };
      this.renderHistoryListContent(container, list, viewEntry.options);
    });

    this.renderHistoryListContent(container, list, options);
  }

  private renderHistoryListContent(
    container: HTMLElement,
    list: HTMLElement,
    options: HistoryRenderOptions
  ): void {
    const { plugin, state } = this.deps;
    if (options.signal?.aborted) return;

    list.empty();
    const allConversations = plugin.getConversationList();

    if (allConversations.length === 0) {
      list.createDiv({ cls: 'claudian-plus-history-empty', text: 'No conversations' });
      return;
    }

    // Sort by lastResponseAt (fallback to createdAt) descending
    const searchQuery = (options.searchQuery ?? this.historySearchQuery).trim().toLowerCase();
    this.queueHistorySearchIndex(allConversations, searchQuery, options);
    const conversations = [...allConversations]
      .filter((conversation) => {
        if (!searchQuery) return true;
        const haystack = [
          conversation.title,
          conversation.preview,
          conversation.providerId,
          conversation.searchText,
        ].join(' ').toLowerCase();
        return haystack.includes(searchQuery);
      })
      .sort((a, b) => {
      return (b.lastResponseAt ?? b.createdAt) - (a.lastResponseAt ?? a.createdAt);
    });
    if (conversations.length === 0) {
      if (!this.historySearchIndexingPromise) {
        list.createDiv({ cls: 'claudian-plus-history-empty', text: 'No matching conversations' });
      } else {
        list.createDiv({
          cls: 'claudian-plus-history-search-status',
          text: localeText('正在索引历史会话…', 'Indexing conversation history…'),
        });
      }
      return;
    }
    if (this.historySearchIndexingPromise) {
      list.createDiv({
        cls: 'claudian-plus-history-search-status',
        text: localeText('正在索引历史会话…', 'Indexing conversation history…'),
      });
    }
    const pageSize = Math.max(1, options.pageSize ?? DEFAULT_HISTORY_PAGE_SIZE);
    const visibleCount = Math.max(pageSize, options.visibleCount ?? pageSize);
    const visibleConversations = conversations.slice(0, visibleCount);

    for (const conv of visibleConversations) {
      if (options.signal?.aborted) return;
      const fallbackOpenState: HistoryConversationOpenState =
        conv.id === state.currentConversationId ? 'current' : 'closed';
      const conversationStatus = this.getHistoryConversationStatus(conv.id, fallbackOpenState, options);
      const { openState, isRunning } = conversationStatus;
      const isCurrent = openState === 'current';
      const isOpen = openState === 'open';
      const item = list.createDiv({
        cls: [
          'claudian-plus-history-item',
          isCurrent ? 'active' : '',
          isOpen ? 'open' : '',
          isRunning ? 'running' : '',
        ].filter(Boolean).join(' '),
      });
      item.setAttribute('data-open-state', openState);
      item.setAttribute('data-running', isRunning ? 'true' : 'false');
      item.setAttribute('data-tab-location', conversationStatus.location ?? 'current-view');
      if (typeof conversationStatus.tabIndex === 'number') {
        item.setAttribute('data-tab-index', String(conversationStatus.tabIndex));
      }

      const iconEl = item.createDiv({ cls: 'claudian-plus-history-item-icon' });
      setIcon(iconEl, this.getHistoryItemIcon(openState, isRunning));

      const content = item.createDiv({ cls: 'claudian-plus-history-item-content' });
      const titleEl = content.createDiv({ cls: 'claudian-plus-history-item-title', text: conv.title });
      titleEl.setAttribute('title', conv.title);
      content.createDiv({
        cls: 'claudian-plus-history-item-date',
        text: this.getHistoryItemStatusText(conversationStatus, conv.lastResponseAt ?? conv.createdAt),
      });

      if (!isCurrent) {
        content.addEventListener('click', (e) => {
          e.stopPropagation();
          if (this.isHistoryNewTabModifierClick(e) && options.onOpenConversationInNewTab) {
            e.preventDefault();
            this.openConversationInNewTab(options, conv.id, true);
            return;
          }

          runConversationAction(
            () => this.runHistoryAction(
              () => options.onSelectConversation(conv.id),
              'Failed to load conversation',
            ),
            'Failed to load conversation',
          );
        });

        if (options.onOpenConversationInNewTab) {
          content.addEventListener('auxclick', (e) => {
            if (e.button !== 1) return;
            e.preventDefault();
            e.stopPropagation();
            this.openConversationInNewTab(options, conv.id, true);
          });
        }
      }

      item.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.showHistoryContextMenu(item, conv.id, conv.title, isCurrent, options, e);
      });

      const actions = item.createDiv({ cls: 'claudian-plus-history-item-actions' });

      // Show regenerate button if title generation failed, or loading indicator if pending
      if (conv.titleGenerationStatus === 'pending') {
        const loadingEl = actions.createSpan({ cls: 'claudian-plus-action-btn claudian-plus-action-loading' });
        setIcon(loadingEl, 'loader-2');
        loadingEl.setAttribute('aria-label', 'Generating title...');
      } else if (conv.titleGenerationStatus === 'failed') {
        const regenerateBtn = actions.createEl('button', { cls: 'claudian-plus-action-btn' });
        setIcon(regenerateBtn, 'refresh-cw');
        regenerateBtn.setAttribute('aria-label', 'Regenerate title');
        regenerateBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          runConversationAction(
            () => this.regenerateTitle(conv.id),
            'Failed to regenerate response',
          );
        });
      }

      if (openState === 'closed' && options.onOpenConversationInNewTab) {
        const openInNewTabBtn = actions.createEl('button', {
          cls: 'claudian-plus-action-btn claudian-plus-open-new-tab-btn',
        });
        setIcon(openInNewTabBtn, 'square-plus');
        openInNewTabBtn.setAttribute('aria-label', 'Open in new tab');
        openInNewTabBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.openConversationInNewTab(options, conv.id, true);
        });
      }

      const renameBtn = actions.createEl('button', { cls: 'claudian-plus-action-btn' });
      setIcon(renameBtn, 'pencil');
      renameBtn.setAttribute('aria-label', 'Rename');
      renameBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.showRenameInput(item, conv.id, conv.title);
      });

      const deleteBtn = actions.createEl('button', { cls: 'claudian-plus-action-btn claudian-plus-delete-btn' });
      setIcon(deleteBtn, 'trash-2');
      deleteBtn.setAttribute('aria-label', 'Delete');
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        runConversationAction(
          () => this.runHistoryAction(
            () => this.deleteHistoryConversation(conv.id, options),
            'Failed to delete conversation',
          ),
          'Failed to delete conversation',
        );
      });
    }

    if (visibleConversations.length < conversations.length && !options.signal?.aborted) {
      const loadMoreButton = list.createEl('button', {
        cls: 'claudian-plus-history-load-more',
        text: `Load more (${conversations.length - visibleConversations.length} remaining)`,
      });
      loadMoreButton.addEventListener('click', () => {
        if (options.signal?.aborted) return;
        this.renderHistoryItems(container, {
          ...options,
          visibleCount: visibleCount + pageSize,
        });
      });
    }
  }

  private queueHistorySearchIndex(
    conversations: ReturnType<FeatureAppHost['getConversationList']>,
    searchQuery: string,
    options: HistoryRenderOptions,
  ): void {
    const plugin = this.deps.plugin;
    if (!plugin.ensureConversationSearchIndex || !searchQuery || options.signal?.aborted) {
      return;
    }

    const missingIds = conversations
      .filter((conversation) => (
        !conversation.searchText && !this.historySearchIndexedIds.has(conversation.id)
      ))
      .map((conversation) => conversation.id);
    this.historySearchRefresh = { onRerender: options.onRerender, signal: options.signal };
    if (missingIds.length === 0 || this.historySearchIndexingPromise) {
      return;
    }

    for (const id of missingIds) {
      this.historySearchIndexedIds.add(id);
    }

    this.historySearchIndexingPromise = plugin.ensureConversationSearchIndex(missingIds)
      .catch(() => undefined)
      .finally(() => {
        this.historySearchIndexingPromise = null;
        const refresh = this.historySearchRefresh;
        this.historySearchRefresh = null;
        if (!refresh?.signal?.aborted && !this.deps.isDisposed?.()) {
          refresh?.onRerender();
        }
      });
  }

  private getHistoryConversationStatus(
    conversationId: string,
    fallbackOpenState: HistoryConversationOpenState,
    options: HistoryRenderOptions,
  ): HistoryConversationStatus {
    const status = options.getConversationStatus?.(conversationId);
    if (status) return status;

    return {
      openState: options.getConversationOpenState?.(conversationId) ?? fallbackOpenState,
      isRunning: false,
    };
  }

  private getHistoryItemStatusText(
    status: HistoryConversationStatus,
    timestamp: number,
  ): string {
    const { openState, isRunning } = status;
    const location = status.location ?? 'current-view';

    if (openState !== 'closed' && location === 'other-view') {
      return isRunning ? 'Running in another pane' : 'Open in another pane';
    }

    if (isRunning) {
      if (openState === 'closed') return 'Running';
      return `Running in ${this.getHistoryTabLabel(status)}`;
    }

    switch (openState) {
      case 'current':
        return typeof status.tabIndex === 'number'
          ? `Current tab ${status.tabIndex}`
          : 'Current session';
      case 'open':
        return `Open in ${this.getHistoryTabLabel(status)}`;
      case 'closed':
        return formatConversationTimestamp(timestamp);
    }
  }

  private getHistoryTabLabel(status: HistoryConversationStatus): string {
    if (typeof status.tabIndex === 'number') {
      return `tab ${status.tabIndex}`;
    }

    if (status.openState === 'current') {
      return 'current tab';
    }

    return 'tab';
  }

  private getHistoryItemIcon(
    openState: HistoryConversationOpenState,
    isRunning: boolean,
  ): string {
    if (isRunning) return 'loader-2';
    if (openState === 'current') return 'message-square-dot';
    return 'message-square';
  }

  private isHistoryNewTabModifierClick(event: MouseEvent): boolean {
    return !event.altKey && !event.shiftKey && (event.metaKey || event.ctrlKey);
  }

  private async runHistoryAction(
    action: () => Promise<void> | void,
    errorMessage: string,
  ): Promise<void> {
    try {
      await action();
    } catch {
      feedbackBus.retryable('history.action.failed', errorMessage, action);
    }
  }

  private showHistoryContextMenu(
    item: HTMLElement,
    conversationId: string,
    title: string,
    isCurrent: boolean,
    options: HistoryRenderOptions,
    event: MouseEvent,
  ): void {
    const menu = new Menu();
    const fallbackOpenState: HistoryConversationOpenState = isCurrent ? 'current' : 'closed';
    const { openState } = this.getHistoryConversationStatus(conversationId, fallbackOpenState, options);

    if (openState !== 'current') {
      if (openState === 'closed' && options.onOpenConversationInNewTab) {
        menu.addItem((menuItem) => menuItem
          .setTitle('Open in new tab')
          .onClick(() => {
            void this.runHistoryAction(
              () => options.onOpenConversationInNewTab?.(conversationId, true),
              'Failed to load conversation',
            );
          }));
        menu.addItem((menuItem) => menuItem
          .setTitle('Open in background tab')
          .onClick(() => {
            void this.runHistoryAction(
              () => options.onOpenConversationInNewTab?.(conversationId, false),
              'Failed to load conversation',
            );
          }));
      } else if (openState === 'open') {
        menu.addItem((menuItem) => menuItem
          .setTitle('Switch to open session')
          .onClick(() => {
            void this.runHistoryAction(
              () => options.onSelectConversation(conversationId),
              'Failed to load conversation',
            );
          }));
      }
    }

    menu.addItem((menuItem) => menuItem
      .setTitle('Rename')
      .onClick(() => {
        this.showRenameInput(item, conversationId, title);
      }));
    menu.addItem((menuItem) => menuItem
      .setTitle('Delete')
      .onClick(() => {
        void this.runHistoryAction(
          () => this.deleteHistoryConversation(conversationId, options),
          'Failed to delete conversation',
        );
      }));

    menu.showAtMouseEvent(event);
  }

  private async deleteHistoryConversation(
    conversationId: string,
    options: HistoryRenderOptions,
  ): Promise<void> {
    const { plugin, state } = this.deps;
    if (state.isStreaming) return;

    await plugin.deleteConversation(conversationId);
    this.deps.uiStatePersistence?.release(conversationId);
    options.onRerender();

    if (conversationId === state.currentConversationId) {
      await this.loadActive();
    }
  }

  /** Shows inline rename input for a conversation. */
  private showRenameInput(item: HTMLElement, convId: string, currentTitle: string): void {
    const titleEl = item.querySelector('.claudian-plus-history-item-title') as HTMLElement;
    if (!titleEl) return;

    const input = item.createEl('input', {
      cls: 'claudian-plus-rename-input',
      attr: { type: 'text', value: currentTitle },
    });

    titleEl.replaceWith(input);
    input.focus();
    input.select();

    const finishRename = async () => {
      try {
        const newTitle = input.value.trim() || currentTitle;
        await this.deps.plugin.renameConversation(convId, newTitle);
        this.updateHistoryDropdown();
      } catch {
        feedbackBus.retryable('conversation.rename.failed', 'Failed to rename conversation', () => this.deps.plugin.renameConversation(convId, input.value.trim() || currentTitle));
      }
    };

    input.addEventListener('blur', () => {
      runConversationAction(finishRename, 'Failed to rename conversation');
    });
    input.addEventListener('keydown', (e) => {
      // Check !e.isComposing for IME support (Chinese, Japanese, Korean, etc.)
      if (e.key === 'Enter' && !e.isComposing) {
        input.blur();
      } else if (e.key === 'Escape' && !e.isComposing) {
        input.value = currentTitle;
        input.blur();
      }
    });
  }

  // ============================================
  // Welcome & Greeting
  // ============================================

  /** Generates a dynamic greeting based on time/day. */
  getGreeting(): string {
    const now = new Date();
    const hour = now.getHours();
    const day = now.getDay(); // 0 = Sunday, 6 = Saturday
    const name = this.deps.plugin.settings.userName?.trim();

    // Helper to optionally personalize a greeting (with fallback for no-name case)
    const personalize = (base: string, noNameFallback?: string): string =>
      name ? `${base}, ${name}` : (noNameFallback ?? base);

    // Day-specific greetings (some personalized, some universal)
    const dayGreetings: Record<number, string[]> = {
      0: [personalize('Happy Sunday'), 'Sunday session?', 'Welcome to the weekend'],
      1: [personalize('Happy Monday'), personalize('Back at it', 'Back at it!')],
      2: [personalize('Happy Tuesday')],
      3: [personalize('Happy Wednesday')],
      4: [personalize('Happy Thursday')],
      5: [personalize('Happy Friday'), personalize('That Friday feeling')],
      6: [personalize('Happy Saturday', 'Happy Saturday!'), personalize('Welcome to the weekend')],
    };

    // Time-specific greetings
    const getTimeGreetings = (): string[] => {
      if (hour >= 5 && hour < 12) {
        return [personalize('Good morning'), 'Coffee and Claudian Plus time?'];
      } else if (hour >= 12 && hour < 18) {
        return [personalize('Good afternoon'), personalize('Hey there'), personalize("How's it going") + '?'];
      } else if (hour >= 18 && hour < 22) {
        return [personalize('Good evening'), personalize('Evening'), personalize('How was your day') + '?'];
      } else {
        return ['Hello, night owl', personalize('Evening')];
      }
    };

    // General greetings
    const generalGreetings = [
      personalize('Hey there'),
      name ? `Hi ${name}, how are you?` : 'Hi, how are you?',
      personalize("How's it going") + '?',
      personalize('Welcome back') + '!',
      personalize("What's new") + '?',
      ...(name ? [`${name} returns!`] : []),
      localeText('有什么想法？', 'What would you like to work on?'),
    ];

    // Combine day + time + general greetings, pick randomly
    const allGreetings = [
      ...(dayGreetings[day] || []),
      ...getTimeGreetings(),
      ...generalGreetings,
    ];

    return allGreetings[Math.floor(Math.random() * allGreetings.length)];
  }

  /** Updates welcome element visibility based on message count. */
  updateWelcomeVisibility(): void {
    const welcomeEl = this.deps.getWelcomeEl();
    if (!welcomeEl) return;

    if (this.deps.state.messages.length === 0) {
      welcomeEl.removeClass('claudian-plus-hidden');
    } else {
      welcomeEl.addClass('claudian-plus-hidden');
    }
  }

  /** Returns the current welcome element, if any. */
  getWelcomeEl(): HTMLElement | null {
    return this.deps.getWelcomeEl();
  }

  /**
   * Initializes the welcome greeting for a new tab without a conversation.
   * Called when a new tab is activated and has no conversation loaded.
   */
  initializeWelcome(): void {
    const welcomeEl = this.deps.getWelcomeEl();
    if (!welcomeEl) return;

    // Initialize file context to auto-attach the currently focused note
    const fileCtx = this.deps.getFileContextManager();
    fileCtx?.resetForNewConversation();
    fileCtx?.autoAttachActiveFile();

    // Only render if not already present
    if (!welcomeEl.querySelector('.claudian-plus-welcome-greeting')) {
      // Delegate to the renderer so the constellation cube is created
      // through the same code path as startNewConversation().
      const newWelcomeEl = this.deps.renderer.renderMessages([], () => this.getGreeting());
      this.deps.setWelcomeEl(newWelcomeEl);
    }

    this.updateWelcomeVisibility();
  }

  // ============================================
  // Utilities
  // ============================================

  /** Generates a fallback title from the first message (used when AI fails). */
  generateFallbackTitle(firstMessage: string): string {
    const firstSentence = firstMessage.split(/[.!?\n]/)[0].trim();
    const autoTitle = firstSentence.substring(0, 50);
    const suffix = firstSentence.length > 50 ? '...' : '';
    return `${autoTitle}${suffix}`;
  }

  /** Regenerates AI title for a conversation. */
  async regenerateTitle(conversationId: string): Promise<void> {
    const { plugin } = this.deps;
    if (!plugin.settings.enableAutoTitleGeneration) return;

    // Title generation is delegated to the active provider service
    const fullConv = await plugin.getConversationById(conversationId);
    if (!fullConv || fullConv.messages.length < 1) return;

    const titleService = this.deps.getTitleGenerationService();
    if (!titleService) return;

    // Find first user message by role (not by index)
    const firstUserMsg = fullConv.messages.find(m => m.role === 'user');
    if (!firstUserMsg) return;

    const userContent = firstUserMsg.displayContent
      ?? extractUserDisplayContent(firstUserMsg.content)
      ?? firstUserMsg.content;

    // Store current title to check if user renames during generation
    const expectedTitle = fullConv.title;

    // Set pending status before starting generation
    await plugin.updateConversation(conversationId, { titleGenerationStatus: 'pending' });
    this.updateHistoryDropdown();

    // The user triggered this regeneration explicitly, so prefer the manual
    // entry point, which bypasses the automatic saving-mode policy and budget.
    const generateTitle = titleService.generateTitleManually
      ? titleService.generateTitleManually.bind(titleService)
      : titleService.generateTitle.bind(titleService);

    // Fire async AI title generation
    await generateTitle(
      conversationId,
      userContent,
      async (convId, result) => {
        // Check if conversation still exists and user hasn't manually renamed
        const currentConv = await plugin.getConversationById(convId);
        if (!currentConv) return;

        // Only apply AI title if user hasn't manually renamed (title still matches expected)
        const userManuallyRenamed = currentConv.title !== expectedTitle;

        if (result.success && !userManuallyRenamed) {
          await plugin.renameConversation(convId, result.title);
          await plugin.updateConversation(convId, { titleGenerationStatus: 'success' });
        } else if (!userManuallyRenamed) {
          // Keep existing title, mark as failed (only if user hasn't renamed)
          await plugin.updateConversation(convId, { titleGenerationStatus: 'failed' });
        } else {
          // User manually renamed, clear the status (user's choice takes precedence)
          await plugin.updateConversation(convId, { titleGenerationStatus: undefined });
        }
        this.updateHistoryDropdown();
      }
    );
  }

  // ============================================
  // History Dropdown Rendering (for Claudian Plus View)
  // ============================================

  /**
   * Renders the history dropdown content to a provided container.
   * Used by Claudian Plus View to render the dropdown with custom selection callback.
   */
  renderHistoryDropdown(
    container: HTMLElement,
    options: Omit<HistoryRenderOptions, 'onRerender'>,
  ): void {
    this.renderHistoryItems(container, {
      ...options,
      onRerender: () => this.renderHistoryDropdown(container, options),
    });
  }
}
