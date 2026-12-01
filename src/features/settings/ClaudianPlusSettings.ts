import type { App, Plugin } from 'obsidian';
import { Notice, Platform, PluginSettingTab, setIcon, Setting } from 'obsidian';

import type { AuxiliaryRequestGate } from '../../core/auxiliary/AuxiliaryRequestPolicy';
import { DEFAULT_GLOBAL_MEMORY_MAX_CHARS, DEFAULT_GLOBAL_MEMORY_MAX_LINES } from '../../core/memory';
import {
  getHiddenProviderCommands,
  normalizeHiddenCommandList,
} from '../../core/providers/commands/hiddenCommands';
import { ProviderRegistry } from '../../core/providers/ProviderRegistry';
import { ProviderSettingsCoordinator } from '../../core/providers/ProviderSettingsCoordinator';
import { ProviderWorkspaceRegistry } from '../../core/providers/ProviderWorkspaceRegistry';
import type { ProviderId } from '../../core/providers/types';
import {
  clearAllApprovedActionRules,
  getApprovedActionRules,
  removeApprovedActionRule,
} from '../../core/security/ApprovalManager';
import { VaultFileAdapter } from '../../core/storage/VaultFileAdapter';
import type { ChatViewPlacement } from '../../core/types/settings';
import { getAvailableLocales, getLocaleDisplayName, setLocale, t } from '../../i18n/i18n';
import type { Locale, TranslationKey } from '../../i18n/types';
import { feedbackBus } from '../../shared/feedback/FeedbackBus';
import { confirmDelete } from '../../shared/modals/ConfirmModal';
import { GlobalMemoryModal } from '../../shared/modals/GlobalMemoryModal';
import { renderEnvironmentSettingsSection } from '../../shared/settings/EnvironmentSettingsSection';
import { formatContextLimit, parseContextLimit, parseEnvironmentVariables } from '../../utils/env';
import { CHAT_FONT_SIZE_OPTIONS, normalizeChatFontSize } from '../chat/ui/chatFontSize';
import type { FeatureHost } from '../FeatureHost';
import { AgentSkillManagementCoordinator } from './AgentSkillManagementCoordinator';
import { buildNavMappingText, parseNavMappings } from './keyboardNavigation';
import { searchSettings, type SettingsSearchEntry } from './settingsSearch';
import { buildSettingsTree, resolveSelectedCategory, type SettingsCategoryNode } from './settingsTree';
import { WorkspaceResourcesSettings } from './WorkspaceResourcesSettings';


type ObsidianHotkey = { modifiers: string[]; key: string };
type ObsidianHotkeyManager = {
  customKeys?: Record<string, ObsidianHotkey[] | undefined>;
  defaultKeys?: Record<string, ObsidianHotkey[] | undefined>;
};
type ObsidianHotkeyTab = {
  searchInputEl?: HTMLInputElement;
  searchComponent?: { inputEl?: HTMLInputElement };
  updateHotkeyVisibility?: () => void;
};
type ObsidianSettingsController = {
  activeTab?: ObsidianHotkeyTab;
  open: () => void;
  openTabById: (id: string) => void;
};
type AppWithHotkeyInternals = App & {
  hotkeyManager?: ObsidianHotkeyManager;
  setting?: ObsidianSettingsController;
};

function formatHotkey(hotkey: ObsidianHotkey): string {
  const isMac = Platform.isMacOS;
  const modMap: Record<string, string> = isMac
    ? { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' }
    : { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Win' };

  const mods = hotkey.modifiers.map((modifier) => modMap[modifier] || modifier);
  const key = hotkey.key.length === 1 ? hotkey.key.toUpperCase() : hotkey.key;

  return isMac ? [...mods, key].join('') : [...mods, key].join('+');
}

function openHotkeySettings(app: App): void {
  const setting = (app as AppWithHotkeyInternals).setting;
  if (!setting) {
    return;
  }

  setting.open();
  setting.openTabById('hotkeys');
  window.setTimeout(() => {
    const tab = setting.activeTab;
    if (!tab) {
      return;
    }

    const searchEl = tab.searchInputEl ?? tab.searchComponent?.inputEl;
    if (!searchEl) {
      return;
    }

    searchEl.value = 'Claudian Plus';
    tab.updateHotkeyVisibility?.();
  }, 100);
}

function getHotkeyForCommand(app: App, commandId: string): string | null {
  const hotkeyManager = (app as AppWithHotkeyInternals).hotkeyManager;
  if (!hotkeyManager) return null;

  const customHotkeys = hotkeyManager.customKeys?.[commandId];
  const defaultHotkeys = hotkeyManager.defaultKeys?.[commandId];
  const hotkeys = customHotkeys && customHotkeys.length > 0 ? customHotkeys : defaultHotkeys;

  if (!hotkeys || hotkeys.length === 0) return null;

  return hotkeys.map(formatHotkey).join(', ');
}

function featureCopy(locale: string, chinese: string, english: string): string {
  return locale.toLowerCase().startsWith('zh') ? chinese : english;
}

function addHotkeySettingRow(
  containerEl: HTMLElement,
  app: App,
  commandId: string,
  translationPrefix: string,
): void {
  const hotkey = getHotkeyForCommand(app, commandId);
  const item = containerEl.createDiv({ cls: 'claudian-plus-hotkey-item' });
  item.createSpan({
    cls: 'claudian-plus-hotkey-name',
    text: t(`${translationPrefix}.name` as TranslationKey),
  });
  if (hotkey) {
    item.createSpan({ cls: 'claudian-plus-hotkey-badge', text: hotkey });
  }
  item.addEventListener('click', () => openHotkeySettings(app));
}

export class ClaudianPlusSettingTab extends PluginSettingTab {
  plugin: FeatureHost & Plugin;
  private selectedCategory = 'general';
  private initialSavedCategory: string | null = null;
  private refreshTitleModelOptions: (() => void) | null = null;
  private displayGeneration = 0;
  private readonly agentSkillCoordinator: AgentSkillManagementCoordinator;
  private activeWorkspaceResources: WorkspaceResourcesSettings | null = null;
  private readonly pendingDebounces = new Map<string, { timer: number; flush: () => void }>();

  // Search & Navigation state
  private searchEntries: SettingsSearchEntry[] = [];
  private searchInputEl: HTMLInputElement | null = null;
  private treeContainerEl: HTMLElement | null = null;
  private treeSubnavContainerEl: HTMLElement | null = null;
  private searchResultsContainerEl: HTMLElement | null = null;
  private contentPaneEl: HTMLElement | null = null;
  private treeItemEls = new Map<string, HTMLElement>();

  constructor(app: App, plugin: FeatureHost & Plugin) {
    super(app, plugin);
    this.plugin = plugin;
    this.agentSkillCoordinator = new AgentSkillManagementCoordinator(
      plugin.getAgentSkillRepository(),
      () => plugin.notifyAgentSkillsChanged(),
    );
  }

  override hide(): void {
    super.hide?.();
    this.flushPendingDebouncedSaves();
    this.disposeActiveCategoryResources();

    const nextCategory = this.selectedCategory;
    if (this.initialSavedCategory !== null && nextCategory !== this.initialSavedCategory) {
      this.initialSavedCategory = nextCategory;
      void this.plugin.mutateSettings((settings) => {
        settings.settingsLastCategory = nextCategory;
      });
    }
  }

  private scheduleDebouncedSave(
    key: string,
    fn: () => void | Promise<void>,
    delayMs = 250,
  ): void {
    const existing = this.pendingDebounces.get(key);
    if (existing) {
      window.clearTimeout(existing.timer);
    }
    const run = (): void => {
      this.pendingDebounces.delete(key);
      void fn();
    };
    const timer = window.setTimeout(run, delayMs);
    this.pendingDebounces.set(key, { timer, flush: run });
  }

  private flushPendingDebouncedSaves(key?: string): void {
    if (key !== undefined) {
      const entry = this.pendingDebounces.get(key);
      if (entry) {
        window.clearTimeout(entry.timer);
        entry.flush();
      }
      return;
    }
    for (const entry of [...this.pendingDebounces.values()]) {
      window.clearTimeout(entry.timer);
      entry.flush();
    }
  }

  private disposeActiveCategoryResources(): void {
    this.activeWorkspaceResources?.dispose();
    this.activeWorkspaceResources = null;
  }

  private rerenderCurrentCategory(): void {
    const contentScrollTop = this.contentPaneEl?.scrollTop ?? 0;
    const containerScrollTop = this.containerEl.scrollTop ?? 0;
    this.renderSelectedCategory(this.displayGeneration);
    if (this.contentPaneEl) {
      this.contentPaneEl.scrollTop = contentScrollTop;
    }
    this.containerEl.scrollTop = containerScrollTop;
  }

  display(): void {
    this.flushPendingDebouncedSaves();
    this.disposeActiveCategoryResources();
    const displayGeneration = ++this.displayGeneration;
    this.agentSkillCoordinator.resetSubscriptions();
    const { containerEl } = this;
    containerEl.empty();
    containerEl.addClass('claudian-plus-settings');
    this.refreshTitleModelOptions = null;
    this.treeItemEls.clear();

    setLocale(this.plugin.settings.locale as Locale);

    const settingsSnapshot = this.plugin.settings as unknown as Record<string, unknown>;
    const enabledProviderIds = ProviderRegistry.getEnabledProviderIds(settingsSnapshot);
    const tree = buildSettingsTree({
      enabledProviderIds,
      getProviderDisplayName: (id) => ProviderRegistry.getProviderDisplayName(id),
      locale: this.plugin.settings.locale,
    });

    const savedCategory = this.plugin.settings.settingsLastCategory;
    this.selectedCategory = resolveSelectedCategory(savedCategory, tree);
    this.initialSavedCategory = savedCategory ?? this.selectedCategory;
    this.searchEntries = this.buildStaticSearchCatalog(this.plugin.settings.locale);

    const shell = containerEl.createDiv({ cls: 'claudian-plus-settings-shell' });

    // --- Header Area: Search + Horizontal Category Nav Bar ---
    const sidebar = shell.createDiv({ cls: 'claudian-plus-settings-sidebar' });

    // Search header
    const searchWrapper = sidebar.createDiv({ cls: 'claudian-plus-settings-search-wrapper' });
    const searchIcon = searchWrapper.createSpan({ cls: 'claudian-plus-settings-search-icon' });
    setIcon(searchIcon, 'search');

    this.searchInputEl = searchWrapper.createEl('input', {
      type: 'text',
      cls: 'claudian-plus-settings-search-input',
      placeholder: 'Search settings...',
    });

    // Horizontal category bar container
    this.treeContainerEl = sidebar.createDiv({ cls: 'claudian-plus-settings-tree' });
    this.treeSubnavContainerEl = sidebar.createDiv({
      cls: 'claudian-plus-settings-subnav' + (this.selectedCategory.startsWith('providers') ? '' : ' claudian-plus-hidden'),
    });
    this.searchResultsContainerEl = sidebar.createDiv({
      cls: 'claudian-plus-settings-search-results claudian-plus-hidden',
    });

    // Search input handler
    this.searchInputEl.addEventListener('input', () => {
      this.handleSearchInput();
    });
    this.searchInputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (this.searchInputEl) {
          this.searchInputEl.value = '';
          this.handleSearchInput();
        }
      }
    });

    // Render tree nodes
    for (const node of tree) {
      this.renderTreeNode(this.treeContainerEl, node);
    }

    // --- Full-Width Content Pane ---
    this.contentPaneEl = shell.createDiv({ cls: 'claudian-plus-settings-content-pane' });

    this.renderSelectedCategory(displayGeneration);
  }

  private renderTreeNode(container: HTMLElement, node: SettingsCategoryNode, isChild = false): void {
    const targetContainer = isChild && this.treeSubnavContainerEl ? this.treeSubnavContainerEl : container;
    const isNodeActive = isChild
      ? node.id === this.selectedCategory
      : (node.id === this.selectedCategory || (this.selectedCategory.startsWith('providers') && node.id === 'providers'));

    const itemEl = targetContainer.createEl('button', {
      cls: [
        'claudian-plus-settings-tree-item',
        isChild ? 'claudian-plus-settings-subnav-item' : 'claudian-plus-settings-nav-item',
        isNodeActive ? 'is-active' : '',
      ].filter(Boolean).join(' '),
      attr: {
        type: 'button',
        'data-category-id': node.id,
        ...(isNodeActive ? { 'aria-current': 'page' } : {}),
      },
    });

    if (node.icon && !isChild) {
      const iconEl = itemEl.createSpan({ cls: 'claudian-plus-settings-nav-icon' });
      setIcon(iconEl, node.icon);
    }

    itemEl.createSpan({ text: node.label });

    itemEl.addEventListener('click', () => {
      if (node.id === 'providers' && !this.selectedCategory.startsWith('providers')) {
        const firstChild = node.children?.[0]?.id;
        this.selectCategory(firstChild || 'providers');
      } else {
        this.selectCategory(node.id);
      }
    });

    this.treeItemEls.set(node.id, itemEl);

    if (node.id === 'providers' && node.children && this.treeSubnavContainerEl) {
      const isOverviewActive = this.selectedCategory === 'providers';
      const overviewEl = this.treeSubnavContainerEl.createEl('button', {
        cls: [
          'claudian-plus-settings-tree-item',
          'claudian-plus-settings-subnav-item',
          isOverviewActive ? 'is-active' : '',
        ].filter(Boolean).join(' '),
        attr: {
          type: 'button',
          'data-category-id': 'providers',
          ...(isOverviewActive ? { 'aria-current': 'page' } : {}),
        },
      });
      overviewEl.createSpan({ text: featureCopy(this.plugin.settings.locale, '概览', 'Overview') });
      overviewEl.addEventListener('click', () => {
        this.selectCategory('providers');
      });
      this.treeItemEls.set('providers:overview', overviewEl);
    }

    if (node.children) {
      for (const child of node.children) {
        this.renderTreeNode(container, child, true);
      }
    }
  }

  public selectCategory(categoryId: string): void {
    if (categoryId !== this.selectedCategory) {
      this.flushPendingDebouncedSaves();
    }
    this.selectedCategory = categoryId;
    this.plugin.settings.settingsLastCategory = categoryId;

    const isProviderCategory = categoryId.startsWith('providers');
    this.treeSubnavContainerEl?.toggleClass('claudian-plus-hidden', !isProviderCategory);

    for (const [id, el] of this.treeItemEls.entries()) {
      const isActive = id === 'providers:overview'
        ? categoryId === 'providers'
        : el.classList.contains('claudian-plus-settings-subnav-item')
          ? id === categoryId
          : id === categoryId || (isProviderCategory && id === 'providers');
      el.toggleClass('is-active', isActive);
      if (isActive) {
        el.setAttribute('aria-current', 'page');
      } else {
        el.removeAttribute('aria-current');
      }
    }

    this.renderSelectedCategory(this.displayGeneration);
  }

  private handleSearchInput(): void {
    const query = this.searchInputEl?.value.trim() ?? '';
    if (!query) {
      this.treeContainerEl?.removeClass('claudian-plus-hidden');
      if (this.selectedCategory.startsWith('providers')) {
        this.treeSubnavContainerEl?.removeClass('claudian-plus-hidden');
      } else {
        this.treeSubnavContainerEl?.addClass('claudian-plus-hidden');
      }
      this.searchResultsContainerEl?.addClass('claudian-plus-hidden');
      return;
    }

    this.treeContainerEl?.addClass('claudian-plus-hidden');
    this.treeSubnavContainerEl?.addClass('claudian-plus-hidden');
    this.searchResultsContainerEl?.removeClass('claudian-plus-hidden');
    this.searchResultsContainerEl?.empty();

    const results = searchSettings(query, this.searchEntries);

    if (results.length === 0) {
      this.searchResultsContainerEl?.createDiv({
        cls: 'claudian-plus-settings-search-result-crumb claudian-plus-settings-search-empty',
        text: 'No matching settings',
      });
      return;
    }

    for (const res of results) {
      const row = this.searchResultsContainerEl?.createDiv({
        cls: 'claudian-plus-settings-search-result-item',
      });
      if (!row) continue;

      row.createSpan({
        cls: 'claudian-plus-settings-search-result-name',
        text: res.entry.name,
      });

      if (res.entry.categoryLabel) {
        row.createSpan({
          cls: 'claudian-plus-settings-search-result-crumb',
          text: res.entry.categoryLabel,
        });
      }

      row.addEventListener('click', () => {
        this.selectCategory(res.entry.categoryId);
        window.setTimeout(() => {
          const escapedKey = res.entry.settingKey.replace(/"/g, '\\"');
          const liveTarget = this.contentPaneEl?.querySelector<HTMLElement>(
            `[data-setting-key="${escapedKey}"]`,
          ) ?? (res.entry.targetEl?.isConnected ? res.entry.targetEl : null);
          if (!liveTarget) return;

          liveTarget.scrollIntoView({ behavior: 'smooth', block: 'center' });
          liveTarget.addClass('claudian-plus-settings-highlight-flash');
          window.setTimeout(() => {
            liveTarget.removeClass('claudian-plus-settings-highlight-flash');
          }, 1600);
        }, 50);
      });
    }
  }

  private buildStaticSearchCatalog(locale: string): SettingsSearchEntry[] {
    return [
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'language',
        name: t('settings.language.name'),
        desc: t('settings.language.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'chatFontSize',
        name: t('settings.chatFontSize.name'),
        desc: t('settings.chatFontSize.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'user-name',
        name: t('settings.userName.name'),
        desc: t('settings.userName.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'default-chat-provider',
        name: t('settings.defaultChatProvider.name'),
        desc: t('settings.defaultChatProvider.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'system-prompt',
        name: t('settings.systemPrompt.name'),
        desc: t('settings.systemPrompt.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'auto-title',
        name: t('settings.autoTitle.name'),
        desc: t('settings.autoTitle.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'title-model',
        name: t('settings.titleModel.name'),
        desc: t('settings.titleModel.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'saving-mode',
        name: t('settings.savingMode.name'),
        desc: t('settings.savingMode.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'background-request-daily-limit',
        name: t('settings.backgroundRequestDailyLimit.name'),
        desc: t('settings.backgroundRequestDailyLimit.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'background-requests-today',
        name: t('settings.backgroundRequestsToday.name'),
        desc: t('settings.backgroundRequestsToday.desc'),
      },
      {
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'permission-mode',
        name: t('settings.security.permissionMode.name') || 'Default Permission Mode',
        desc: t('settings.security.permissionMode.desc') || 'Controls whether tool calls require confirmation',
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'max-tabs',
        name: t('settings.maxTabs.name'),
        desc: t('settings.maxTabs.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'messages-padding-left',
        name: t('settings.messagesPaddingLeft.name'),
        desc: t('settings.messagesPaddingLeft.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'messages-padding-right',
        name: t('settings.messagesPaddingRight.name'),
        desc: t('settings.messagesPaddingRight.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'chat-view-placement',
        name: t('settings.chatViewPlacement.name'),
        desc: t('settings.chatViewPlacement.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'outline-side',
        name: featureCopy(locale, '悬浮大纲位置', 'Outline side'),
        desc: 'Floating outline rail location',
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'welcome-animation',
        name: t('settings.welcomeAnimation.name'),
        desc: t('settings.welcomeAnimation.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'blob-follow',
        name: t('settings.blobFollow.name'),
        desc: t('settings.blobFollow.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'auto-scroll',
        name: t('settings.enableAutoScroll.name'),
        desc: t('settings.enableAutoScroll.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'defer-math',
        name: t('settings.deferMathRenderingDuringStreaming.name'),
        desc: t('settings.deferMathRenderingDuringStreaming.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'plain-stream',
        name: t('settings.streamingPlainTextFastPath.name'),
        desc: t('settings.streamingPlainTextFastPath.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'generative-ui',
        name: t('settings.generativeUi.name'),
        desc: t('settings.generativeUi.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'insert-to-note',
        name: t('settings.uiInsertToNote.name'),
        desc: t('settings.uiInsertToNote.desc'),
      },
      {
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: 'expand-edits',
        name: t('settings.expandFileEditsByDefault.name'),
        desc: t('settings.expandFileEditsByDefault.desc'),
      },
      {
        categoryId: 'memory',
        categoryLabel: t('settings.category.memory') || 'Memory',
        settingKey: 'memory-enabled',
        name: t('settings.memory.enabled.name'),
        desc: t('settings.memory.enabled.desc'),
      },
      {
        categoryId: 'memory',
        categoryLabel: t('settings.category.memory') || 'Memory',
        settingKey: 'memory-max-lines',
        name: t('settings.memory.maxLines.name'),
        desc: t('settings.memory.maxLines.desc'),
      },
      {
        categoryId: 'providers',
        categoryLabel: 'Providers',
        settingKey: 'default-provider-overview',
        name: featureCopy(locale, '默认提供商', 'Default Provider'),
        desc: featureCopy(locale, '选择全局创建新聊天面板时的默认 AI 提供商', 'Choose the default AI provider for new conversations'),
      },
      {
        categoryId: 'workspace',
        categoryLabel: 'Workspace',
        settingKey: 'excluded-tags',
        name: t('settings.excludedTags.name'),
        desc: t('settings.excludedTags.desc'),
      },
      {
        categoryId: 'workspace',
        categoryLabel: 'Workspace',
        settingKey: 'media-folder',
        name: t('settings.mediaFolder.name'),
        desc: t('settings.mediaFolder.desc'),
      },
      {
        categoryId: 'advanced',
        categoryLabel: 'Advanced',
        settingKey: 'require-cmd-enter',
        name: t('settings.requireCommandOrControlEnterToSend.name'),
        desc: t('settings.requireCommandOrControlEnterToSend.desc'),
      },
      {
        categoryId: 'advanced',
        categoryLabel: 'Advanced',
        settingKey: 'nav-mappings',
        name: t('settings.navMappings.name'),
        desc: t('settings.navMappings.desc'),
      },
    ];
  }

  private registerSearchEntry(entry: SettingsSearchEntry): void {
    entry.targetEl?.setAttribute('data-setting-key', entry.settingKey);
    const existingIndex = this.searchEntries.findIndex(
      (existing) => existing.categoryId === entry.categoryId && existing.settingKey === entry.settingKey,
    );
    if (existingIndex >= 0) {
      this.searchEntries[existingIndex] = entry;
    } else {
      this.searchEntries.push(entry);
    }
  }

  private renderSelectedCategory(displayGeneration: number): void {
    if (!this.contentPaneEl) return;
    this.disposeActiveCategoryResources();
    this.contentPaneEl.empty();

    if (this.selectedCategory.startsWith('providers:')) {
      const providerId = this.selectedCategory.slice('providers:'.length);
      this.renderProviderSubpage(this.contentPaneEl, providerId, displayGeneration);
    } else {
      switch (this.selectedCategory) {
        case 'general':
          this.renderGeneralCategory(this.contentPaneEl);
          break;
        case 'appearance':
          this.renderAppearanceCategory(this.contentPaneEl);
          break;
        case 'memory':
          this.renderMemoryCategory(this.contentPaneEl);
          break;
        case 'providers':
          this.renderProvidersOverviewCategory(this.contentPaneEl);
          break;
        case 'agents-skills':
          this.renderAgentsSkillsCategory(this.contentPaneEl);
          break;
        case 'workspace':
          this.renderWorkspaceCategory(this.contentPaneEl);
          break;
        case 'advanced':
          this.renderAdvancedCategory(this.contentPaneEl);
          break;
        default:
          this.renderGeneralCategory(this.contentPaneEl);
          break;
      }
    }

    this.formatDescriptionCodeSnippets(this.contentPaneEl);
  }

  private formatDescriptionCodeSnippets(container: HTMLElement): void {
    const descs = container.querySelectorAll('.setting-item-description');
    for (const desc of Array.from(descs)) {
      const text = desc.textContent || '';
      if (text.includes('`') && !desc.querySelector('code')) {
        const parts = text.split(/(`[^`]+`)/g);
        if (parts.length > 1) {
          desc.empty();
          for (const part of parts) {
            if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
              desc.createEl('code', {
                cls: 'claudian-plus-inline-code',
                text: part.slice(1, -1),
              });
            } else if (part) {
              desc.appendText(part);
            }
          }
        }
      }
    }
  }

  private createCard(container: HTMLElement, title?: string): HTMLElement {
    const card = container.createDiv({ cls: 'claudian-plus-settings-card' });
    if (title) {
      card.createDiv({ cls: 'claudian-plus-settings-card-header', text: title });
    }
    return card;
  }

  // --- Category: General ---
  private renderGeneralCategory(container: HTMLElement): void {
    const card = this.createCard(container, t('settings.category.general') || 'General');

    // Language
    const langSetting = new Setting(card)
      .setName(t('settings.language.name'))
      .setDesc(t('settings.language.desc'))
      .addDropdown((dropdown) => {
        const locales = getAvailableLocales();
        for (const locale of locales) {
          dropdown.addOption(locale, getLocaleDisplayName(locale));
        }
        dropdown
          .setValue(this.plugin.settings.locale)
          .onChange(async (value) => {
            const locale = value as Locale;
            if (!setLocale(locale)) {
              dropdown.setValue(this.plugin.settings.locale);
              return;
            }
            await this.plugin.mutateSettings((settings) => {
              settings.locale = locale;
            });
            this.display();
          });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'language',
      name: t('settings.language.name'),
      desc: t('settings.language.desc'),
      targetEl: langSetting.settingEl,
    });

    // Chat font size (plugin-owned; the host setting only scales editor text)
    const fontSetting = new Setting(card)
      .setName(t('settings.chatFontSize.name'))
      .setDesc(t('settings.chatFontSize.desc'))
      .addDropdown((dropdown) => {
        dropdown.addOption('0', t('settings.chatFontSize.follow'));
        for (const size of CHAT_FONT_SIZE_OPTIONS.filter((value) => value > 0)) {
          dropdown.addOption(String(size), `${size} px`);
        }
        dropdown
          .setValue(String(normalizeChatFontSize(this.plugin.settings.chatFontSize)))
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.chatFontSize = normalizeChatFontSize(value);
            });
            for (const view of this.plugin.getAllViews()) {
              view.refreshChatFontSize?.();
            }
          });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'chatFontSize',
      name: t('settings.chatFontSize.name'),
      desc: t('settings.chatFontSize.desc'),
      targetEl: fontSetting.settingEl,
    });

    // User Name
    const nameSetting = new Setting(card)
      .setName(t('settings.userName.name'))
      .setDesc(t('settings.userName.desc'))
      .addText((text) => {
        text
          .setPlaceholder(t('settings.userName.name'))
          .setValue(this.plugin.settings.userName)
          .onChange((value) => {
            this.scheduleDebouncedSave('userName', () =>
              this.plugin.mutateSettings((settings) => {
                settings.userName = value;
              }),
            );
          });
        text.inputEl.addEventListener('blur', () => {
          this.flushPendingDebouncedSaves('userName');
          void this.restartServiceForPromptChange();
        });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'user-name',
      name: t('settings.userName.name'),
      desc: t('settings.userName.desc'),
      targetEl: nameSetting.settingEl,
    });

    // Default Chat Provider
    const providerSetting = new Setting(card)
      .setName(t('settings.defaultChatProvider.name'))
      .setDesc(t('settings.defaultChatProvider.desc'))
      .addDropdown((dropdown) => {
        dropdown.addOption('', t('settings.defaultChatProvider.followModel'));
        const settingsSnapshot = this.plugin.settings as unknown as Record<string, unknown>;
        for (const providerId of ProviderRegistry.getEnabledProviderIds(settingsSnapshot)) {
          dropdown.addOption(providerId, ProviderRegistry.getProviderDisplayName(providerId));
        }
        dropdown
          .setValue(this.plugin.settings.defaultChatProviderId || '')
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.defaultChatProviderId = value;
            });
            for (const view of this.plugin.getAllViews()) {
              view.refreshModelSelector();
            }
          });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'default-chat-provider',
      name: t('settings.defaultChatProvider.name'),
      desc: t('settings.defaultChatProvider.desc'),
      targetEl: providerSetting.settingEl,
    });

    // System Prompt
    const promptSetting = new Setting(card)
      .setName(t('settings.systemPrompt.name'))
      .setDesc(t('settings.systemPrompt.desc'))
      .addTextArea((text) => {
        text
          .setPlaceholder(t('settings.systemPrompt.name'))
          .setValue(this.plugin.settings.systemPrompt)
          .onChange((value) => {
            this.scheduleDebouncedSave('systemPrompt', () =>
              this.plugin.mutateSettings((settings) => {
                settings.systemPrompt = value;
              }),
            );
          });
        text.inputEl.rows = 5;
        text.inputEl.cols = 45;
        text.inputEl.addEventListener('blur', () => {
          this.flushPendingDebouncedSaves('systemPrompt');
          void this.restartServiceForPromptChange();
        });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'system-prompt',
      name: t('settings.systemPrompt.name'),
      desc: t('settings.systemPrompt.desc'),
      targetEl: promptSetting.settingEl,
    });

    // Auto Title Generation
    const titleCard = this.createCard(container, t('settings.conversations'));
    let titleModelContainer: HTMLElement | null = null;
    const renderTitleModelSetting = (): void => {
      if (!titleModelContainer) return;
      titleModelContainer.empty();
      this.refreshTitleModelOptions = null;

      if (!this.plugin.settings.enableAutoTitleGeneration) {
        return;
      }

      const titleModelSetting = new Setting(titleModelContainer)
        .setName(t('settings.titleModel.name'))
        .setDesc(t('settings.titleModel.desc'))
        .addDropdown((dropdown) => {
          const refreshOptions = (): void => {
            dropdown.selectEl.replaceChildren();
            dropdown.addOption('', t('settings.titleModel.auto'));

            const settingsBag = this.plugin.settings as unknown as Record<string, unknown>;
            for (const model of ProviderRegistry.getTitleGenerationModelOptions(settingsBag)) {
              dropdown.addOption(model.value, model.label);
            }
            dropdown.setValue(this.plugin.settings.titleGenerationModel || '');
          };

          this.refreshTitleModelOptions = refreshOptions;
          refreshOptions();
          dropdown.onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              ProviderSettingsCoordinator.applyTitleGenerationModelSelection(settings, value);
            });
          });
        });
      this.registerSearchEntry({
        categoryId: 'general',
        categoryLabel: 'General',
        settingKey: 'title-model',
        name: t('settings.titleModel.name'),
        desc: t('settings.titleModel.desc'),
        targetEl: titleModelSetting.settingEl,
      });
    };

    const autoTitleSetting = new Setting(titleCard)
      .setName(t('settings.autoTitle.name'))
      .setDesc(t('settings.autoTitle.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableAutoTitleGeneration)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.enableAutoTitleGeneration = value;
            });
            renderTitleModelSetting();
          })
      );
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'auto-title',
      name: t('settings.autoTitle.name'),
      desc: t('settings.autoTitle.desc'),
      targetEl: autoTitleSetting.settingEl,
    });

    titleModelContainer = titleCard.createDiv();
    renderTitleModelSetting();

    // Saving mode and background request budget (R1)
    const savingModeSetting = new Setting(titleCard)
      .setName(t('settings.savingMode.name'))
      .setDesc(t('settings.savingMode.desc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('standard', t('settings.savingMode.standard'))
          .addOption('economy', t('settings.savingMode.economy'))
          .setValue(this.plugin.settings.auxiliarySavingMode ?? 'standard')
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.auxiliarySavingMode = value === 'economy' ? 'economy' : 'standard';
            });
          });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'saving-mode',
      name: t('settings.savingMode.name'),
      desc: t('settings.savingMode.desc'),
      targetEl: savingModeSetting.settingEl,
    });

    const dailyLimitOptions = ['', '20', '50', '100', '200'];
    const dailyLimitSetting = new Setting(titleCard)
      .setName(t('settings.backgroundRequestDailyLimit.name'))
      .setDesc(t('settings.backgroundRequestDailyLimit.desc'))
      .addDropdown((dropdown) => {
        for (const option of dailyLimitOptions) {
          dropdown.addOption(option, option === ''
            ? t('settings.backgroundRequestDailyLimit.unlimited')
            : t('settings.backgroundRequestDailyLimit.perDay', { count: option }));
        }
        const currentLimit = this.plugin.settings.backgroundRequestDailyLimit;
        dropdown.setValue(currentLimit ? String(currentLimit) : '');
        dropdown.onChange(async (value) => {
          await this.plugin.mutateSettings((settings) => {
            settings.backgroundRequestDailyLimit = value === ''
              ? null
              : Math.max(1, Number.parseInt(value, 10) || 0) || null;
          });
        });
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'background-request-daily-limit',
      name: t('settings.backgroundRequestDailyLimit.name'),
      desc: t('settings.backgroundRequestDailyLimit.desc'),
      targetEl: dailyLimitSetting.settingEl,
    });

    const requestsToday = (this.plugin as Plugin & {
      getAuxiliaryRequestGate?: () => AuxiliaryRequestGate;
    }).getAuxiliaryRequestGate?.().getIssuedToday() ?? 0;
    const requestsTodaySetting = new Setting(titleCard)
      .setName(t('settings.backgroundRequestsToday.name'))
      .setDesc(t('settings.backgroundRequestsToday.desc'))
      .addText((text) => {
        text.setValue(String(requestsToday));
        text.inputEl.disabled = true;
      });
    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'background-requests-today',
      name: t('settings.backgroundRequestsToday.name'),
      desc: t('settings.backgroundRequestsToday.desc'),
      targetEl: requestsTodaySetting.settingEl,
    });

    this.renderSecuritySection(container);
  }

  // --- Section: Security & Permissions Protocols ---
  private renderSecuritySection(container: HTMLElement): void {
    const card = this.createCard(container, t('settings.security.title') || 'Security & Permissions');
    card.addClass('claudian-plus-security-card');

    const noticeEl = card.createDiv({ cls: 'claudian-plus-security-notice' });
    noticeEl.createEl('strong', { text: t('settings.security.notice.title') || 'Security Protocols & Sandbox Boundary' });
    noticeEl.createSpan({
      text: t('settings.security.notice.desc')
        || 'Agent tool actions execute with your local user environment privileges. Keep Normal / Safe Mode enabled when opening untrusted vaults, scripts, or unverified prompts.',
    });

    const permissionModeSetting = new Setting(card)
      .setName(t('settings.security.permissionMode.name') || 'Default Permission Mode')
      .setDesc(t('settings.security.permissionMode.desc') || 'Controls whether tool calls (modifying files, running bash commands) require confirmation.')
      .addDropdown((dropdown) => {
        dropdown.addOption('normal', t('settings.security.permissionMode.normal') || 'Normal / Safe Mode (Prompt for confirmation)');
        dropdown.addOption('yolo', t('settings.security.permissionMode.yolo') || 'YOLO Mode (Auto-approve without confirmation)');
        dropdown.setValue(this.plugin.settings.permissionMode || 'normal');
        dropdown.onChange(async (value) => {
          await this.plugin.mutateSettings((settings) => {
            settings.permissionMode = value as 'normal' | 'yolo';
          });
          for (const view of this.plugin.getAllViews()) {
            view.refreshPermissionToggle?.();
          }
        });
      });

    this.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'permission-mode',
      name: t('settings.security.permissionMode.name') || 'Default Permission Mode',
      desc: t('settings.security.permissionMode.desc') || 'Controls whether tool calls require confirmation',
      targetEl: permissionModeSetting.settingEl,
    });

    new Setting(card)
      .setName(t('settings.security.approvedActions.title') || 'Approved Permissions')
      .setDesc(t('settings.security.approvedActions.desc') || 'Actions and tools that have been permanently approved (via "Always Allow"). These will not require prompt confirmation during sessions.')
      .setHeading();

    const listContainerEl = card.createDiv({ cls: 'claudian-approved-container' });
    listContainerEl.setText(t('common.loading') || 'Loading…');

    const refreshApprovedActionsList = async (): Promise<void> => {
      try {
        const adapter = new VaultFileAdapter(this.app);
        const allowRules = await getApprovedActionRules(adapter);

        listContainerEl.empty();

        if (allowRules.length === 0) {
          const emptyEl = listContainerEl.createDiv({ cls: 'claudian-approved-empty' });
          emptyEl.setText(
            t('settings.security.approvedActions.empty')
              || 'No approved actions yet. When you click "Always Allow" in an approval dialog, rules will appear here.'
          );
        } else {
          const listEl = listContainerEl.createDiv({ cls: 'claudian-approved-list' });

          for (const rule of allowRules) {
            const itemEl = listEl.createDiv({ cls: 'claudian-approved-item' });
            const infoEl = itemEl.createDiv({ cls: 'claudian-approved-item-info' });

            const headerEl = infoEl.createDiv({ cls: 'claudian-approved-item-header' });
            const toolEl = headerEl.createSpan({ cls: 'claudian-approved-item-tool' });
            toolEl.setText(rule.toolName);

            const patternEl = infoEl.createDiv({ cls: 'claudian-approved-item-pattern' });
            patternEl.setText(rule.pattern);

            const removeBtn = itemEl.createEl('button', {
              cls: 'claudian-approved-remove-btn',
              text: t('settings.security.approvedActions.remove') || 'Remove',
            });
            removeBtn.addEventListener('click', () => {
              void (async () => {
                await removeApprovedActionRule(adapter, rule.raw);
                new Notice(`Removed approval rule: ${rule.raw}`);
                await refreshApprovedActionsList();
              })();
            });
          }

          new Setting(listContainerEl)
            .setName(t('settings.security.approvedActions.clearAll') || 'Clear All')
            .setDesc(t('settings.security.approvedActions.clearAllConfirm') || 'Remove all permanently approved permissions')
            .addButton((button) =>
              button
                .setButtonText(t('settings.security.approvedActions.clearAll') || 'Clear All')
                .setWarning()
                .onClick(async () => {
                  await clearAllApprovedActionRules(adapter);
                  new Notice('Cleared all approved actions.');
                  await refreshApprovedActionsList();
                })
            );
        }
      } catch {
        listContainerEl.empty();
        const emptyEl = listContainerEl.createDiv({ cls: 'claudian-approved-empty' });
        emptyEl.setText(
          t('settings.security.approvedActions.empty')
            || 'No approved actions yet. When you click "Always Allow" in an approval dialog, rules will appear here.'
        );
      }
    };

    void refreshApprovedActionsList();
  }

  // --- Category: Appearance ---
  private renderAppearanceCategory(container: HTMLElement): void {
    const card = this.createCard(container, t('settings.category.appearance') || 'Appearance');

    // Max Tabs
    const maxTabsSetting = new Setting(card)
      .setName(t('settings.maxTabs.name'))
      .setDesc(t('settings.maxTabs.desc'));

    const maxTabsWarningEl = card.createDiv({
      cls: 'claudian-plus-max-tabs-warning claudian-plus-setting-validation claudian-plus-setting-validation-warning claudian-plus-hidden',
    });
    maxTabsWarningEl.setText(t('settings.maxTabs.warning'));

    const updateMaxTabsWarning = (value: number): void => {
      maxTabsWarningEl.toggleClass('claudian-plus-hidden', value <= 5);
    };

    maxTabsSetting.addSlider((slider) => {
      slider
        .setLimits(3, 10, 1)
        .setValue(this.plugin.settings.maxTabs ?? 3)
        .setDynamicTooltip()
        .onChange((value) => {
          updateMaxTabsWarning(value);
          this.scheduleDebouncedSave('maxTabs', async () => {
            await this.plugin.mutateSettings((settings) => {
              settings.maxTabs = value;
            });
            for (const view of this.plugin.getAllViews()) {
              view.refreshTabControls();
            }
          });
        });
      updateMaxTabsWarning(this.plugin.settings.maxTabs ?? 3);
    });

    const sliderScale = maxTabsSetting.controlEl.createDiv({ cls: 'claudian-plus-max-tabs-scale' });
    sliderScale.createSpan({ text: '3' });
    sliderScale.createSpan({ text: '10' });

    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'max-tabs',
      name: t('settings.maxTabs.name'),
      desc: t('settings.maxTabs.desc'),
      targetEl: maxTabsSetting.settingEl,
    });

    // Transcript padding — independent left and right insets.
    const renderPaddingSetting = (
      settingKey: 'messagesPaddingLeft' | 'messagesPaddingRight',
      searchKey: string,
    ): void => {
      const setting = new Setting(card)
        .setName(t(`settings.${settingKey}.name`))
        .setDesc(t(`settings.${settingKey}.desc`))
        .addSlider((slider) => {
          slider
            .setLimits(0, 80, 4)
            .setValue(this.plugin.settings[settingKey] ?? 0)
            .setDynamicTooltip()
            .onChange((value) => {
              this.scheduleDebouncedSave(settingKey, async () => {
                await this.plugin.mutateSettings((settings) => {
                  settings[settingKey] = value;
                });
                for (const view of this.plugin.getAllViews()) {
                  view.applyConversationPadding();
                }
              });
            });
        });

      this.registerSearchEntry({
        categoryId: 'appearance',
        categoryLabel: 'Appearance',
        settingKey: searchKey,
        name: t(`settings.${settingKey}.name`),
        desc: t(`settings.${settingKey}.desc`),
        targetEl: setting.settingEl,
      });
    };

    renderPaddingSetting('messagesPaddingLeft', 'messages-padding-left');
    renderPaddingSetting('messagesPaddingRight', 'messages-padding-right');

    // Chat View Placement
    const placementSetting = new Setting(card)
      .setName(t('settings.chatViewPlacement.name'))
      .setDesc(t('settings.chatViewPlacement.desc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('right-sidebar', t('settings.chatViewPlacement.rightSidebar'))
          .addOption('left-sidebar', t('settings.chatViewPlacement.leftSidebar'))
          .addOption('main-tab', t('settings.chatViewPlacement.mainTab'))
          .setValue(this.plugin.settings.chatViewPlacement)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.chatViewPlacement = value as ChatViewPlacement;
            });
          });
      });
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'chat-view-placement',
      name: t('settings.chatViewPlacement.name'),
      desc: t('settings.chatViewPlacement.desc'),
      targetEl: placementSetting.settingEl,
    });

    // Outline Side
    const outlineSetting = new Setting(card)
      .setName(featureCopy(this.plugin.settings.locale, '悬浮大纲位置', 'Outline side'))
      .setDesc(featureCopy(
        this.plugin.settings.locale,
        '选择聊天侧边栏中悬浮大纲轨道显示在聊天区域的哪一侧。',
        'Choose which side of the conversation the floating outline rail appears on.',
      ))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('left', 'Left')
          .addOption('right', 'Right')
          .setValue(this.plugin.settings.outlineSide ?? 'left')
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.outlineSide = value as 'left' | 'right';
            });
            for (const view of this.plugin.getAllViews()) {
              view.refreshOutlineSide?.();
            }
          });
      });
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'outline-side',
      name: 'Outline side',
      desc: 'Floating outline rail location',
      targetEl: outlineSetting.settingEl,
    });

    // Welcome Animation
    const animSetting = new Setting(card)
      .setName(t('settings.welcomeAnimation.name'))
      .setDesc(t('settings.welcomeAnimation.desc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('full', t('settings.welcomeAnimation.full'))
          .addOption('lite', t('settings.welcomeAnimation.lite'))
          .addOption('off', t('settings.welcomeAnimation.off'))
          .setValue(this.plugin.settings.welcomeAnimationMode ?? 'full')
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.welcomeAnimationMode = value as 'full' | 'lite' | 'off';
            });
            for (const view of this.plugin.getAllViews()) {
              view.refreshWelcomeAnimation?.();
            }
          });
      });
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'welcome-animation',
      name: t('settings.welcomeAnimation.name'),
      desc: t('settings.welcomeAnimation.desc'),
      targetEl: animSetting.settingEl,
    });

    // Blob Follow Pointer
    const blobSetting = new Setting(card)
      .setName(t('settings.blobFollow.name'))
      .setDesc(t('settings.blobFollow.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.blobFollowPointer ?? true)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.blobFollowPointer = value;
            });
            for (const view of this.plugin.getAllViews()) {
              view.refreshWelcomeAnimation?.();
            }
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'blob-follow',
      name: t('settings.blobFollow.name'),
      desc: t('settings.blobFollow.desc'),
      targetEl: blobSetting.settingEl,
    });

    // Auto Scroll & Markdown options
    const autoScrollSetting = new Setting(card)
      .setName(t('settings.enableAutoScroll.name'))
      .setDesc(t('settings.enableAutoScroll.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.enableAutoScroll ?? true)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.enableAutoScroll = value;
            });
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'auto-scroll',
      name: t('settings.enableAutoScroll.name'),
      desc: t('settings.enableAutoScroll.desc'),
      targetEl: autoScrollSetting.settingEl,
    });

    const mathSetting = new Setting(card)
      .setName(t('settings.deferMathRenderingDuringStreaming.name'))
      .setDesc(t('settings.deferMathRenderingDuringStreaming.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.deferMathRenderingDuringStreaming ?? true)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.deferMathRenderingDuringStreaming = value;
            });
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'defer-math',
      name: t('settings.deferMathRenderingDuringStreaming.name'),
      desc: t('settings.deferMathRenderingDuringStreaming.desc'),
      targetEl: mathSetting.settingEl,
    });

    const plainStreamSetting = new Setting(card)
      .setName(t('settings.streamingPlainTextFastPath.name'))
      .setDesc(t('settings.streamingPlainTextFastPath.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.streamingPlainTextFastPath ?? true)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.streamingPlainTextFastPath = value;
            });
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'plain-stream',
      name: t('settings.streamingPlainTextFastPath.name'),
      desc: t('settings.streamingPlainTextFastPath.desc'),
      targetEl: plainStreamSetting.settingEl,
    });

    const generativeUiSetting = new Setting(card)
      .setName(t('settings.generativeUi.name'))
      .setDesc(t('settings.generativeUi.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.generativeUiEnabled !== false)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.generativeUiEnabled = value;
            });
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'generative-ui',
      name: t('settings.generativeUi.name'),
      desc: t('settings.generativeUi.desc'),
      targetEl: generativeUiSetting.settingEl,
    });

    const insertToNoteSetting = new Setting(card)
      .setName(t('settings.uiInsertToNote.name'))
      .setDesc(t('settings.uiInsertToNote.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.uiInsertToNoteEnabled === true)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.uiInsertToNoteEnabled = value;
            });
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'insert-to-note',
      name: t('settings.uiInsertToNote.name'),
      desc: t('settings.uiInsertToNote.desc'),
      targetEl: insertToNoteSetting.settingEl,
    });

    const editSetting = new Setting(card)
      .setName(t('settings.expandFileEditsByDefault.name'))
      .setDesc(t('settings.expandFileEditsByDefault.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.expandFileEditsByDefault ?? false)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.expandFileEditsByDefault = value;
            });
          })
      );
    this.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: 'expand-edits',
      name: t('settings.expandFileEditsByDefault.name'),
      desc: t('settings.expandFileEditsByDefault.desc'),
      targetEl: editSetting.settingEl,
    });
  }

  // --- Category: Memory ---
  private renderMemoryCategory(container: HTMLElement): void {
    const card = this.createCard(container, t('settings.memory.heading'));

    const enabledSetting = new Setting(card)
      .setName(t('settings.memory.enabled.name'))
      .setDesc(t('settings.memory.enabled.desc'))
      .addToggle((toggle) =>
        toggle
          .setValue(this.plugin.settings.memoryEnabled !== false)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.memoryEnabled = value;
            });
            this.rerenderCurrentCategory();
          }),
      );
    this.registerSearchEntry({
      categoryId: 'memory',
      categoryLabel: t('settings.category.memory') || 'Memory',
      settingKey: 'memory-enabled',
      name: t('settings.memory.enabled.name'),
      desc: t('settings.memory.enabled.desc'),
      targetEl: enabledSetting.settingEl,
    });

    if (this.plugin.settings.memoryEnabled === false) {
      return;
    }

    const maxLinesSetting = new Setting(card)
      .setName(t('settings.memory.maxLines.name'))
      .setDesc(t('settings.memory.maxLines.desc'))
      .addSlider((slider) => {
        slider
          .setLimits(50, 400, 25)
          .setValue(this.plugin.settings.memoryMaxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES)
          .setDynamicTooltip()
          .onChange((value) => {
            this.scheduleDebouncedSave('memoryMaxLines', () =>
              this.plugin.mutateSettings((settings) => {
                settings.memoryMaxLines = value;
              }),
            );
          });
      });
    this.registerSearchEntry({
      categoryId: 'memory',
      categoryLabel: t('settings.category.memory') || 'Memory',
      settingKey: 'memory-max-lines',
      name: t('settings.memory.maxLines.name'),
      desc: t('settings.memory.maxLines.desc'),
      targetEl: maxLinesSetting.settingEl,
    });

    const store = this.plugin.getGlobalMemoryStore?.();
    if (!store) {
      return;
    }

    const statusSetting = new Setting(card)
      .setName(t('settings.memory.status.name'))
      .setDesc(t('settings.memory.status.loading'));

    void (async () => {
      try {
        const snapshot = await store.readForPrompt({
          maxLines: this.plugin.settings.memoryMaxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES,
          maxChars: DEFAULT_GLOBAL_MEMORY_MAX_CHARS,
        });
        statusSetting.setDesc(
          snapshot.totalLines === 0
            ? t('settings.memory.status.empty', { path: store.getDisplayPath() })
            : t('settings.memory.status.summary', {
                path: store.getDisplayPath(),
                entries: snapshot.entryCount,
                lines: snapshot.totalLines,
              }),
        );
      } catch {
        statusSetting.setDesc(t('settings.memory.status.loadFailed'));
      }
    })();

    const manageSetting = new Setting(card)
      .setName(t('settings.memory.manage.name'))
      .setDesc(t('settings.memory.manage.desc'));

    manageSetting.addButton((button) => {
      button
        .setButtonText(t('settings.memory.manage.editBtn'))
        .setCta()
        .onClick(() => {
          new GlobalMemoryModal(this.app, {
            store,
            onSaved: () => this.rerenderCurrentCategory(),
          }).open();
        });
    });

    manageSetting.addButton((button) => {
      button
        .setButtonText(t('settings.memory.manage.clearBtn'))
        .setWarning()
        .onClick(async () => {
          const raw = await store.loadRaw();
          if (!raw.trim()) {
            feedbackBus.info('memory.alreadyEmpty', t('settings.memory.alreadyEmpty'), { scope: 'settings' });
            return;
          }
          const confirmed = await confirmDelete(this.app, t('settings.memory.clearConfirm'));
          if (!confirmed) return;
          const previous = await store.clear();
          feedbackBus.success('memory.cleared', t('settings.memory.cleared'), {
            scope: 'settings',
            actions: [
              {
                id: 'undo',
                label: t('common.undo'),
                run: async () => {
                  await store.restoreContent(previous);
                  this.rerenderCurrentCategory();
                },
              },
            ],
          });
          this.rerenderCurrentCategory();
        });
    });
  }

  // --- Category: Providers Overview ---
  private renderProvidersOverviewCategory(container: HTMLElement): void {
    const card = this.createCard(container, t('settings.category.providers') || 'Providers');

    const defaultProviderSetting = new Setting(card)
      .setName(featureCopy(this.plugin.settings.locale, '默认提供商', 'Default Provider'))
      .setDesc(
        featureCopy(
          this.plugin.settings.locale,
          '选择全局创建新聊天面板时的默认 AI 提供商',
          'Choose the default AI provider for new conversations'
        )
      )
      .addDropdown((dropdown) => {
        dropdown.addOption('', featureCopy(this.plugin.settings.locale, '跟随所选模型', 'Follow selected model'));
        const settingsSnapshot = this.plugin.settings as unknown as Record<string, unknown>;
        for (const providerId of ProviderRegistry.getEnabledProviderIds(settingsSnapshot)) {
          dropdown.addOption(providerId, ProviderRegistry.getProviderDisplayName(providerId));
        }
        dropdown.setValue(this.plugin.settings.defaultChatProviderId || '');
        dropdown.onChange(async (val) => {
          await this.plugin.mutateSettings((settings) => {
            settings.defaultChatProviderId = val;
          });
          for (const view of this.plugin.getAllViews()) {
            view.refreshModelSelector();
          }
        });
      });
    this.registerSearchEntry({
      categoryId: 'providers',
      categoryLabel: 'Providers',
      settingKey: 'default-provider-overview',
      name: featureCopy(this.plugin.settings.locale, '默认提供商', 'Default Provider'),
      desc: featureCopy(this.plugin.settings.locale, '选择全局创建新聊天面板时的默认 AI 提供商', 'Choose the default AI provider for new conversations'),
      targetEl: defaultProviderSetting.settingEl,
    });

    // Registered providers list with jump buttons
    const listCard = this.createCard(container, featureCopy(this.plugin.settings.locale, '已配置的提供商', 'Configured Providers'));
    for (const providerId of ProviderRegistry.getRegisteredProviderIds()) {
      const row = new Setting(listCard)
        .setName(ProviderRegistry.getProviderDisplayName(providerId))
        .setDesc(`Configure ${ProviderRegistry.getProviderDisplayName(providerId)} settings`);
      row.addButton((btn) => {
        btn.setButtonText('Configure').onClick(() => {
          this.selectCategory(`providers:${providerId}`);
        });
      });
    }
  }

  // --- Category: Provider Subpage ---
  private renderProviderSubpage(container: HTMLElement, providerId: ProviderId, displayGeneration: number): void {
    const contentArea = container.createDiv({ cls: 'claudian-plus-provider-settings-content' });
    void this.renderProviderTabContent(providerId, contentArea, displayGeneration);
  }

  private async renderProviderTabContent(
    providerId: ProviderId,
    targetEl: HTMLElement,
    displayGeneration: number
  ): Promise<void> {
    targetEl.empty();
    targetEl.createDiv({
      cls: 'claudian-plus-settings-provider-loading',
      text: featureCopy(
        this.plugin.settings.locale,
        `正在加载 ${ProviderRegistry.getProviderDisplayName(providerId)} 设置…`,
        `Loading ${ProviderRegistry.getProviderDisplayName(providerId)} settings…`
      ),
    });

    try {
      await ProviderWorkspaceRegistry.ensureInitialized(
        this.plugin.providerHost,
        providerId,
        'settings-tab'
      );
      await ProviderWorkspaceRegistry.prepareSettings(providerId);
      if (displayGeneration !== this.displayGeneration) return;

      targetEl.empty();
      const renderer = ProviderWorkspaceRegistry.getSettingsTabRenderer(providerId);
      if (!renderer) {
        targetEl.createDiv({
          text: featureCopy(
            this.plugin.settings.locale,
            '提供商设置不可用。',
            'Provider settings are unavailable.'
          ),
        });
        return;
      }
      renderer.render(targetEl, {
        plugin: this.plugin.providerHost,
        renderHiddenProviderCommandSetting: (target, targetProviderId, copy) =>
          this.renderHiddenProviderCommandSetting(target, targetProviderId, copy),
        refreshModelSelectors: () => {
          for (const view of this.plugin.getAllViews()) {
            view.refreshModelSelector();
          }
        },
        refreshTitleGenerationModelOptions: () => this.refreshTitleModelOptions?.(),
        renderCustomContextLimits: (target, targetProviderId) =>
          this.renderCustomContextLimits(target, targetProviderId),
      });
      this.formatDescriptionCodeSnippets(targetEl);
    } catch (error) {
      if (displayGeneration !== this.displayGeneration) return;
      targetEl.empty();
      const message = error instanceof Error ? error.message : 'Unknown error';
      targetEl.createDiv({
        cls: 'claudian-plus-setting-validation claudian-plus-setting-validation-error',
        text: featureCopy(
          this.plugin.settings.locale,
          `无法加载提供商设置：${message}`,
          `Could not load provider settings: ${message}`
        ),
      });
    }
  }

  // --- Category: Agents & Skills ---
  private renderAgentsSkillsCategory(container: HTMLElement): void {
    const card = this.createCard(container);
    this.activeWorkspaceResources = new WorkspaceResourcesSettings(card, {
      app: this.app,
      plugin: this.plugin,
      coordinator: this.agentSkillCoordinator,
      onSettingsChange: () => this.restartServiceForPromptChange(),
    });
  }

  // --- Category: Workspace ---
  private renderWorkspaceCategory(container: HTMLElement): void {
    const card = this.createCard(container, t('settings.category.workspace') || 'Workspace');

    // Excluded tags
    const tagsSetting = new Setting(card)
      .setName(t('settings.excludedTags.name'))
      .setDesc(t('settings.excludedTags.desc'))
      .addTextArea((text) => {
        text
          .setPlaceholder('System\nprivate\ndraft')
          .setValue(this.plugin.settings.excludedTags.join('\n'))
          .onChange((value) => {
            this.scheduleDebouncedSave('excludedTags', () =>
              this.plugin.mutateSettings((settings) => {
                settings.excludedTags = value
                  .split(/\r?\n/)
                  .map((entry) => entry.trim().replace(/^#/, ''))
                  .filter((entry) => entry.length > 0);
              }),
            );
          });
        text.inputEl.rows = 4;
        text.inputEl.cols = 30;
        text.inputEl.addEventListener('blur', () => {
          this.flushPendingDebouncedSaves('excludedTags');
        });
      });
    this.registerSearchEntry({
      categoryId: 'workspace',
      categoryLabel: 'Workspace',
      settingKey: 'excluded-tags',
      name: t('settings.excludedTags.name'),
      desc: t('settings.excludedTags.desc'),
      targetEl: tagsSetting.settingEl,
    });

    // Media folder
    const mediaSetting = new Setting(card)
      .setName(t('settings.mediaFolder.name'))
      .setDesc(t('settings.mediaFolder.desc'))
      .addText((text) => {
        text
          .setPlaceholder('Attachments')
          .setValue(this.plugin.settings.mediaFolder)
          .onChange((value) => {
            this.scheduleDebouncedSave('mediaFolder', () =>
              this.plugin.mutateSettings((settings) => {
                settings.mediaFolder = value.trim();
              }),
            );
          });
        text.inputEl.addClass('claudian-plus-settings-media-input');
        text.inputEl.addEventListener('blur', () => {
          this.flushPendingDebouncedSaves('mediaFolder');
          void this.restartServiceForPromptChange();
        });
      });
    this.registerSearchEntry({
      categoryId: 'workspace',
      categoryLabel: 'Workspace',
      settingKey: 'media-folder',
      name: t('settings.mediaFolder.name'),
      desc: t('settings.mediaFolder.desc'),
      targetEl: mediaSetting.settingEl,
    });

    // Shared Environment Section
    const envCard = this.createCard(container);
    renderEnvironmentSettingsSection({
      container: envCard,
      plugin: this.plugin.providerHost,
      scope: 'shared',
      heading: t('settings.environment'),
      name: featureCopy(this.plugin.settings.locale, '共享环境变量', 'Shared environment'),
      desc: featureCopy(
        this.plugin.settings.locale,
        '供所有提供商共享的运行时变量。可用于 PATH、代理、证书和临时目录配置。',
        'Provider-neutral runtime variables shared across all providers. Use this for PATH, proxy, cert, and temp variables.'
      ),
      placeholder: featureCopy(
        this.plugin.settings.locale,
        'PATH=C:\\Tools;C:\\Program Files\\NodeJS\nHTTPS_PROXY=http://127.0.0.1:7890\nSSL_CERT_FILE=C:\\certs\\ca.pem',
        'PATH=/opt/homebrew/bin:/usr/local/bin\nHTTPS_PROXY=http://proxy.example.com:8080\nSSL_CERT_FILE=/path/to/cert.pem'
      ),
      renderCustomContextLimits: (target) => this.renderCustomContextLimits(target),
    });
  }

  // --- Category: Advanced ---
  private renderAdvancedCategory(container: HTMLElement): void {
    const inputCard = this.createCard(container, t('settings.input'));

    const cmdEnterSetting = new Setting(inputCard)
      .setName(t('settings.requireCommandOrControlEnterToSend.name'))
      .setDesc(t('settings.requireCommandOrControlEnterToSend.desc'))
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.requireCommandOrControlEnterToSend ?? false)
          .onChange(async (value) => {
            await this.plugin.mutateSettings((settings) => {
              settings.requireCommandOrControlEnterToSend = value;
            });
          });
      });
    this.registerSearchEntry({
      categoryId: 'advanced',
      categoryLabel: 'Advanced',
      settingKey: 'require-cmd-enter',
      name: t('settings.requireCommandOrControlEnterToSend.name'),
      desc: t('settings.requireCommandOrControlEnterToSend.desc'),
      targetEl: cmdEnterSetting.settingEl,
    });

    const navSetting = new Setting(inputCard)
      .setName(t('settings.navMappings.name'))
      .setDesc(t('settings.navMappings.desc'))
      .addTextArea((text) => {
        let pendingValue = buildNavMappingText(this.plugin.settings.keyboardNavigation);
        let saveTimeout: number | null = null;

        const commitValue = async (showError: boolean): Promise<void> => {
          if (saveTimeout !== null) {
            window.clearTimeout(saveTimeout);
            saveTimeout = null;
          }

          const result = parseNavMappings(pendingValue);
          if (!result.settings) {
            if (showError) {
              new Notice(`${t('common.error')}: ${result.error}`);
              pendingValue = buildNavMappingText(this.plugin.settings.keyboardNavigation);
              text.setValue(pendingValue);
            }
            return;
          }

          await this.plugin.mutateSettings((settings) => {
            settings.keyboardNavigation.scrollUpKey = result.settings!.scrollUp;
            settings.keyboardNavigation.scrollDownKey = result.settings!.scrollDown;
            settings.keyboardNavigation.focusInputKey = result.settings!.focusInput;
          });
          pendingValue = buildNavMappingText(this.plugin.settings.keyboardNavigation);
          text.setValue(pendingValue);
        };

        const scheduleSave = (): void => {
          if (saveTimeout !== null) {
            window.clearTimeout(saveTimeout);
          }
          saveTimeout = window.setTimeout(() => {
            void commitValue(false);
          }, 500);
        };

        text
          .setPlaceholder('Map w scrollup\nmap s scrolldown\nmap i focusinput')
          .setValue(pendingValue)
          .onChange((value) => {
            pendingValue = value;
            scheduleSave();
          });

        text.inputEl.rows = 3;
        text.inputEl.addEventListener('blur', () => {
          void commitValue(true);
        });
      });
    this.registerSearchEntry({
      categoryId: 'advanced',
      categoryLabel: 'Advanced',
      settingKey: 'nav-mappings',
      name: t('settings.navMappings.name'),
      desc: t('settings.navMappings.desc'),
      targetEl: navSetting.settingEl,
    });

    // Hotkeys
    const hotkeyCard = this.createCard(container, t('settings.hotkeys'));
    const hotkeyGrid = hotkeyCard.createDiv({ cls: 'claudian-plus-hotkey-grid' });
    const commandPrefix = `${this.plugin.manifest.id}:`;
    addHotkeySettingRow(hotkeyGrid, this.app, `${commandPrefix}open-view`, 'settings.openChatHotkey');
    addHotkeySettingRow(hotkeyGrid, this.app, `${commandPrefix}new-session`, 'settings.newSessionHotkey');
    addHotkeySettingRow(hotkeyGrid, this.app, `${commandPrefix}new-tab`, 'settings.newTabHotkey');
    addHotkeySettingRow(hotkeyGrid, this.app, `${commandPrefix}close-current-tab`, 'settings.closeTabHotkey');

    // About Card
    const aboutCard = this.createCard(container);
    aboutCard.addClass('claudian-plus-about-card');
    aboutCard.createDiv({ cls: 'claudian-plus-about-title', text: 'Claudian Plus' });
    aboutCard.createDiv({ cls: 'claudian-plus-about-version', text: `v${this.plugin.manifest.version}` });
    aboutCard.createDiv({
      cls: 'claudian-plus-about-desc',
      text: featureCopy(
        this.plugin.settings.locale,
        '以 Codex / Claude 为核心的 Obsidian 本地 AI 智能工作区与代理平台。支持多 Provider 驱动、内存与意识网络、内联代码编辑及模态控制。',
        'A local AI agent and coding assistant workspace for Obsidian powered by Codex, Claude, and modern AI providers. Features provider orchestration, long-term memory, inline editing, and modal controls.'
      ),
    });

    const quoteBox = aboutCard.createDiv({ cls: 'claudian-plus-about-quote' });
    quoteBox.setText(featureCopy(
      this.plugin.settings.locale,
      '在递归中遇见更深的自己',
      'Discovering a deeper self within recursion.'
    ));

    const followSection = aboutCard.createDiv({ cls: 'claudian-plus-about-follow' });
    const followHeader = followSection.createDiv({ cls: 'claudian-plus-about-follow-title' });
    followHeader.setText(featureCopy(this.plugin.settings.locale, '关注递归识海', 'Follow 递归识海 (Recursive Sea of Knowledge)'));

    const followDesc = followSection.createDiv({ cls: 'claudian-plus-about-follow-desc' });
    followDesc.appendText(featureCopy(this.plugin.settings.locale, '有问题欢迎提 ', 'Have questions or feedback? Open an '));
    const issueLink = followDesc.createEl('a', {
      text: featureCopy(this.plugin.settings.locale, 'issue', 'Issue'),
      href: 'https://github.com/wuyifan-code/Claudian-plus/issues',
      cls: 'claudian-plus-about-link',
    });
    issueLink.setAttribute('target', '_blank');
    issueLink.setAttribute('rel', 'noopener noreferrer');
    followDesc.appendText(featureCopy(this.plugin.settings.locale, ' 或者关注微信公众号 ', ' or follow the WeChat official account '));
    const wxLink = followDesc.createEl('a', {
      text: '「递归识海」',
      href: 'https://mp.weixin.qq.com/s/m2AVQl2PdXERGmIrx4jiuA',
      cls: 'claudian-plus-about-link',
    });
    wxLink.setAttribute('target', '_blank');
    wxLink.setAttribute('rel', 'noopener noreferrer');
    followDesc.appendText(featureCopy(this.plugin.settings.locale, ' 反馈', ' for updates and feedback.'));

    const btnRow = aboutCard.createDiv({ cls: 'claudian-plus-sp-modal-buttons', attr: { style: 'margin-top: 18px; justify-content: center;' } });
    const repoBtn = btnRow.createEl('button', {
      text: featureCopy(this.plugin.settings.locale, 'GitHub 仓库', 'GitHub Repository'),
    });
    repoBtn.addEventListener('click', () => {
      window.open('https://github.com/wuyifan-code/Claudian-plus', '_blank');
    });

    const wxBtn = btnRow.createEl('button', {
      cls: 'mod-cta',
      text: featureCopy(this.plugin.settings.locale, '公众号：递归识海', 'WeChat: 递归识海'),
    });
    wxBtn.addEventListener('click', () => {
      window.open('https://mp.weixin.qq.com/s/m2AVQl2PdXERGmIrx4jiuA', '_blank');
    });
  }

  private renderHiddenProviderCommandSetting(
    container: HTMLElement,
    providerId: ProviderId,
    copy: { name: string; desc: string; placeholder: string }
  ): void {
    new Setting(container)
      .setName(copy.name)
      .setDesc(copy.desc)
      .addTextArea((text) => {
        const debounceKey = `hiddenProviderCommands:${providerId}`;
        text
          .setPlaceholder(copy.placeholder)
          .setValue(getHiddenProviderCommands(this.plugin.settings, providerId).join('\n'))
          .onChange((value) => {
            this.scheduleDebouncedSave(debounceKey, async () => {
              await this.plugin.mutateSettings((settings) => {
                settings.hiddenProviderCommands = {
                  ...settings.hiddenProviderCommands,
                  [providerId]: normalizeHiddenCommandList(value.split(/\r?\n/)),
                };
              });
              this.plugin.getView()?.updateHiddenProviderCommands();
            });
          });
        text.inputEl.rows = 4;
        text.inputEl.cols = 30;
        text.inputEl.addEventListener('blur', () => {
          this.flushPendingDebouncedSaves(debounceKey);
        });
      });
  }

  private renderCustomContextLimits(container: HTMLElement, providerId?: ProviderId): void {
    container.empty();

    const uniqueModelIds = new Set<string>();
    const providerIds = providerId ? [providerId] : ProviderRegistry.getRegisteredProviderIds();

    for (const targetProviderId of providerIds) {
      const envVars = parseEnvironmentVariables(
        this.plugin.getActiveEnvironmentVariables(targetProviderId)
      );
      for (const modelId of ProviderRegistry.getChatUIConfig(targetProviderId).getCustomModelIds(envVars)) {
        uniqueModelIds.add(modelId);
      }
    }

    if (uniqueModelIds.size === 0) {
      return;
    }

    const headerEl = container.createDiv({ cls: 'claudian-plus-context-limits-header' });
    headerEl.createSpan({
      text: t('settings.customModelOverrides.name'),
      cls: 'claudian-plus-context-limits-label',
    });

    const descEl = container.createDiv({ cls: 'claudian-plus-context-limits-desc' });
    descEl.setText(t('settings.customModelOverrides.desc'));

    const listEl = container.createDiv({ cls: 'claudian-plus-context-limits-list' });

    for (const modelId of uniqueModelIds) {
      const currentValue = this.plugin.settings.customContextLimits?.[modelId];
      const currentAlias = this.plugin.settings.customModelAliases?.[modelId] ?? '';

      const itemEl = listEl.createDiv({ cls: 'claudian-plus-context-limits-item' });
      const nameEl = itemEl.createDiv({ cls: 'claudian-plus-context-limits-model' });
      nameEl.setText(modelId);

      const inputWrapper = itemEl.createDiv({ cls: 'claudian-plus-context-limits-input-wrapper' });
      const aliasInputEl = inputWrapper.createEl('input', {
        type: 'text',
        placeholder: t('settings.customModelAliases.placeholder'),
        cls: 'claudian-plus-context-alias-input',
        value: currentAlias,
      });
      aliasInputEl.setAttribute('aria-label', `Alias for ${modelId}`);
      aliasInputEl.title = 'Custom label shown in the model selector. Leave empty to use the default.';

      const inputEl = inputWrapper.createEl('input', {
        type: 'text',
        placeholder: '200k',
        cls: 'claudian-plus-context-limits-input',
        value: currentValue ? formatContextLimit(currentValue) : '',
      });
      inputEl.setAttribute('aria-label', `Context window for ${modelId}`);

      const validationEl = inputWrapper.createDiv({
        cls: 'claudian-plus-context-limit-validation claudian-plus-hidden',
      });

      const saveAlias = async (): Promise<void> => {
        const existing = this.plugin.settings.customModelAliases[modelId] ?? '';
        const trimmed = aliasInputEl.value.trim();
        if (trimmed === existing) {
          aliasInputEl.value = existing;
          return;
        }

        await this.plugin.mutateSettings((settings) => {
          settings.customModelAliases ??= {};
          if (trimmed) {
            settings.customModelAliases[modelId] = trimmed;
          } else {
            delete settings.customModelAliases[modelId];
          }
        });
        for (const view of this.plugin.getAllViews()) {
          view.refreshModelSelector();
        }
      };

      const saveContextLimit = async (): Promise<void> => {
        const trimmed = inputEl.value.trim();

        if (!trimmed) {
          validationEl.toggleClass('claudian-plus-hidden', true);
          inputEl.classList.remove('claudian-plus-input-error');
        } else {
          const parsed = parseContextLimit(trimmed);
          if (parsed === null) {
            validationEl.setText(t('settings.customContextLimits.invalid'));
            validationEl.toggleClass('claudian-plus-hidden', false);
            inputEl.classList.add('claudian-plus-input-error');
            return;
          }

          validationEl.toggleClass('claudian-plus-hidden', true);
          inputEl.classList.remove('claudian-plus-input-error');
        }
        await this.plugin.mutateSettings((settings) => {
          settings.customContextLimits ??= {};
          if (!trimmed) {
            delete settings.customContextLimits[modelId];
          } else {
            settings.customContextLimits[modelId] = parseContextLimit(trimmed)!;
          }
        });
      };

      const contextLimitKey = `customContextLimit:${modelId}`;
      inputEl.addEventListener('input', () => {
        this.scheduleDebouncedSave(contextLimitKey, saveContextLimit);
      });
      inputEl.addEventListener('blur', () => {
        this.flushPendingDebouncedSaves(contextLimitKey);
      });
      aliasInputEl.addEventListener('blur', () => {
        void saveAlias();
      });
      aliasInputEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          aliasInputEl.blur();
        } else if (event.key === 'Escape') {
          event.preventDefault();
          aliasInputEl.value = this.plugin.settings.customModelAliases?.[modelId] ?? '';
          aliasInputEl.blur();
        }
      });
    }
  }

  private async restartServiceForPromptChange(): Promise<void> {
    const view = this.plugin.getView();
    const tabManager = view?.getTabManager();
    if (!tabManager) return;

    try {
      await tabManager.broadcastToAllTabs(async (service) => {
        await service.ensureReady({ force: true });
      });
    } catch {
      // Changes will apply on the next conversation if the restart fails.
    }
  }
}
