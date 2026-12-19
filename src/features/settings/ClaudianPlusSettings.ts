import type { App, Plugin } from 'obsidian';
import { PluginSettingTab, setIcon } from 'obsidian';

import { ProviderRegistry } from '../../core/providers/ProviderRegistry';
import { ProviderWorkspaceRegistry } from '../../core/providers/ProviderWorkspaceRegistry';
import type { ProviderId } from '../../core/providers/types';
import { setLocale, t } from '../../i18n/i18n';
import type { Locale } from '../../i18n/types';
import type { FeatureHost } from '../FeatureHost';
import { AgentSkillManagementCoordinator } from './AgentSkillManagementCoordinator';
import { renderAppearanceSettingsCategory } from './sections/AppearanceSettingsSection';
import { renderGeneralSettingsCategory } from './sections/GeneralSettingsSection';
import { renderMemorySettingsCategory } from './sections/MemorySettingsSection';
import { buildStaticSettingsSearchCatalog } from './sections/settingsSearchCatalog';
import type { SettingsSectionContext } from './sections/types';
import {
  renderAdvancedSettingsCategory,
  renderCustomContextLimits,
  renderHiddenProviderCommandSetting,
  renderProvidersOverviewCategory,
  renderWorkspaceSettingsCategory,
} from './sections/WorkspaceAdvancedSections';
import { renderSettingsNavIcon } from './settingsNavIcons';
import { searchSettings, type SettingsSearchEntry } from './settingsSearch';
import { buildSettingsTree, resolveSelectedCategory, type SettingsCategoryNode } from './settingsTree';
import { WorkspaceResourcesSettings } from './WorkspaceResourcesSettings';

export class ClaudianPlusSettingTab extends PluginSettingTab {
  plugin: FeatureHost & Plugin;
  private selectedCategory = 'general';
  private initialSavedCategory: string | null = null;
  private refreshTitleModelOptions: (() => void) | null = null;
  private displayGeneration = 0;
  private readonly agentSkillCoordinator: AgentSkillManagementCoordinator;
  private readonly sectionContext: SettingsSectionContext;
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
    this.sectionContext = {
      app: this.app,
      plugin: this.plugin,
      createCard: (container, title) => this.createCard(container, title),
      registerSearchEntry: (entry) => this.registerSearchEntry(entry),
      scheduleDebouncedSave: (key, fn, delayMs) => this.scheduleDebouncedSave(key, fn, delayMs),
      flushPendingDebouncedSaves: (key) => this.flushPendingDebouncedSaves(key),
      rerenderCurrentCategory: () => this.rerenderCurrentCategory(),
      refreshTabDisplay: () => this.display(),
      selectCategory: (categoryId) => this.selectCategory(categoryId),
      setRefreshTitleModelOptions: (fn) => {
        this.refreshTitleModelOptions = fn;
      },
      restartServiceForPromptChange: () => this.restartServiceForPromptChange(),
      renderCustomContextLimits: (container, providerId) =>
        renderCustomContextLimits(container, this.sectionContext, providerId),
    };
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
    this.searchEntries = buildStaticSettingsSearchCatalog();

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
      placeholder: t('settings.search.placeholder'),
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
      renderSettingsNavIcon(iconEl, node.id, node.icon);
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
      overviewEl.createSpan({ text: t('settings.providersOverview.overview') });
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
        text: t('settings.search.empty'),
      });
      return;
    }

    for (const res of results) {
      const row = this.searchResultsContainerEl?.createEl('button', {
        cls: 'claudian-plus-settings-search-result-item',
        attr: { type: 'button' },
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
          renderGeneralSettingsCategory(this.contentPaneEl, this.sectionContext);
          break;
        case 'appearance':
          renderAppearanceSettingsCategory(this.contentPaneEl, this.sectionContext);
          break;
        case 'memory':
          renderMemorySettingsCategory(this.contentPaneEl, this.sectionContext);
          break;
        case 'providers':
          renderProvidersOverviewCategory(this.contentPaneEl, this.sectionContext);
          break;
        case 'agents-skills':
          this.renderAgentsSkillsCategory(this.contentPaneEl);
          break;
        case 'workspace':
          renderWorkspaceSettingsCategory(this.contentPaneEl, this.sectionContext);
          break;
        case 'advanced':
          renderAdvancedSettingsCategory(this.contentPaneEl, this.sectionContext);
          break;
        default:
          renderGeneralSettingsCategory(this.contentPaneEl, this.sectionContext);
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

  // --- Category: Provider Subpage ---
  private renderProviderSubpage(container: HTMLElement, providerId: ProviderId, displayGeneration: number): void {
    const contentArea = container.createDiv({ cls: 'claudian-plus-provider-settings-content' });
    void this.renderProviderTabContent(providerId, contentArea, displayGeneration);
  }

  private async renderProviderTabContent(
    providerId: ProviderId,
    targetEl: HTMLElement,
    displayGeneration: number,
  ): Promise<void> {
    const providerDisplayName = ProviderRegistry.getProviderDisplayName(providerId);
    targetEl.empty();
    targetEl.createDiv({
      cls: 'claudian-plus-settings-provider-loading',
      text: t('settings.providersOverview.loading', { name: providerDisplayName }),
    });

    try {
      await ProviderWorkspaceRegistry.ensureInitialized(
        this.plugin.providerHost,
        providerId,
        'settings-tab',
      );
      await ProviderWorkspaceRegistry.prepareSettings(providerId);
      if (displayGeneration !== this.displayGeneration) return;

      targetEl.empty();
      const renderer = ProviderWorkspaceRegistry.getSettingsTabRenderer(providerId);
      if (!renderer) {
        targetEl.createDiv({
          text: t('settings.providersOverview.unavailable'),
        });
        return;
      }
      renderer.render(targetEl, {
        plugin: this.plugin.providerHost,
        renderHiddenProviderCommandSetting: (target, targetProviderId, copy) =>
          renderHiddenProviderCommandSetting(target, targetProviderId, copy, this.sectionContext),
        refreshModelSelectors: () => {
          for (const view of this.plugin.getAllViews()) {
            view.refreshModelSelector();
          }
        },
        refreshTitleGenerationModelOptions: () => this.refreshTitleModelOptions?.(),
        renderCustomContextLimits: (target, targetProviderId) =>
          renderCustomContextLimits(target, this.sectionContext, targetProviderId),
      });
      this.formatDescriptionCodeSnippets(targetEl);
    } catch (error) {
      if (displayGeneration !== this.displayGeneration) return;
      targetEl.empty();
      const message = error instanceof Error ? error.message : 'Unknown error';
      targetEl.createDiv({
        cls: 'claudian-plus-setting-validation claudian-plus-setting-validation-error',
        text: t('settings.providersOverview.loadFailed', { error: message }),
      });
    }
  }

  // --- Category: Agents & Skills ---
  private renderAgentsSkillsCategory(container: HTMLElement): void {
    this.activeWorkspaceResources = new WorkspaceResourcesSettings(container, {
      app: this.app,
      plugin: this.plugin,
      coordinator: this.agentSkillCoordinator,
      onSettingsChange: () => this.restartServiceForPromptChange(),
    });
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
