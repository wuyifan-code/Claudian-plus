import { type App, setIcon } from 'obsidian';

import { ProviderRegistry } from '../../core/providers/ProviderRegistry';
import { ProviderWorkspaceRegistry } from '../../core/providers/ProviderWorkspaceRegistry';
import type { ProviderId } from '../../core/providers/types';
import type { AgentSkillDiagnostic, AgentSkillDocument } from '../../core/skills/AgentSkill';
import { t } from '../../i18n/i18n';
import type { TranslationKey } from '../../i18n/types';
import { AgentSkillDeleteModal, AgentSkillModal } from '../../shared/settings/AgentSkillSettings';
import type { FeatureHost } from '../FeatureHost';
import type { AgentSkillManagementCoordinator } from './AgentSkillManagementCoordinator';
import {
  filterWorkspaceResourceRows,
  loadWorkspaceResources,
  SHARED_SKILL_ROW_KEY_PREFIX,
  type WorkspaceResourceRow,
  type WorkspaceResourceSection,
  type WorkspaceResourceStatus,
} from './workspaceResources';

const SECTIONS: readonly WorkspaceResourceSection[] = ['skills', 'agents', 'mcp', 'commands'];

const STATUS_COPY_KEYS: Record<WorkspaceResourceStatus, TranslationKey> = {
  available: 'settings.workspaceResources.status.available',
  connected: 'settings.workspaceResources.status.connected',
  disabled: 'settings.workspaceResources.status.disabled',
  readonly: 'settings.workspaceResources.status.readonly',
};

function sectionCopyKey(suffix: string): TranslationKey {
  return ('settings.workspaceResources.' + suffix) as TranslationKey;
}

export interface WorkspaceResourcesSettingsOptions {
  app: App;
  plugin: FeatureHost;
  coordinator: AgentSkillManagementCoordinator;
  /** Called after memory/consciousness settings change to restart services. */
  onSettingsChange?: () => void | Promise<void>;
}

/**
 * Aggregated cross-provider view of workspace resources (skills, subagents,
 * MCP servers, commands) rendered as second-level tabs inside the Workspace
 * settings tab. Only shared .agents/skills are editable here; the remaining
 * resources stay provider-managed and are shown read-only.
 */
export class WorkspaceResourcesSettings {
  private renderGeneration = 0;
  private activeSection: WorkspaceResourceSection = 'skills';
  private searchQuery = '';
  private providerIds: ProviderId[] = [];
  private readonly rowCache = new Map<WorkspaceResourceSection, WorkspaceResourceRow[]>();
  private sharedSkillDocs = new Map<string, AgentSkillDocument>();
  private skillDiagnostics: AgentSkillDiagnostic[] = [];

  private readonly rootEl: HTMLDivElement;
  private readonly subTabButtons = new Map<WorkspaceResourceSection, HTMLButtonElement>();
  private readonly subTabCountEls = new Map<WorkspaceResourceSection, HTMLSpanElement>();
  private readonly searchInput: HTMLInputElement;
  private readonly createButton: HTMLButtonElement;
  private readonly contentEl: HTMLDivElement;
  private readonly unsubscribe: () => void;

  constructor(
    containerEl: HTMLElement,
    private readonly options: WorkspaceResourcesSettingsOptions,
  ) {
    this.rootEl = containerEl.createDiv({ cls: 'claudian-plus-wr-manager' });

    const subTabs = this.rootEl.createDiv({ cls: 'claudian-plus-wr-subtabs' });
    for (const section of SECTIONS) {
      const button = subTabs.createEl('button', {
        cls: 'claudian-plus-wr-subtab',
        attr: { type: 'button' },
      });
      button.createSpan({
        cls: 'claudian-plus-wr-subtab-label',
        text: t(sectionCopyKey('tabs.' + section)),
      });
      const countEl = button.createSpan({
        cls: 'claudian-plus-wr-subtab-count claudian-plus-hidden',
      });
      this.subTabCountEls.set(section, countEl);
      button.addEventListener('click', () => {
        if (this.activeSection === section) return;
        this.activeSection = section;
        void this.renderSection();
      });
      this.subTabButtons.set(section, button);
    }

    const toolbar = this.rootEl.createDiv({ cls: 'claudian-plus-wr-toolbar' });
    const searchWrap = toolbar.createDiv({ cls: 'claudian-plus-wr-search-wrap' });
    const searchIcon = searchWrap.createSpan({ cls: 'claudian-plus-wr-search-icon' });
    setIcon(searchIcon, 'search');
    this.searchInput = searchWrap.createEl('input', {
      cls: 'claudian-plus-wr-search',
      attr: {
        type: 'search',
        placeholder: t('settings.workspaceResources.searchPlaceholder'),
      },
    });
    this.searchInput.addEventListener('input', () => {
      this.searchQuery = this.searchInput.value;
      this.renderRows();
    });
    this.createButton = toolbar.createEl('button', {
      cls: 'claudian-plus-wr-create mod-cta',
      text: t('settings.workspaceResources.create'),
      attr: { type: 'button' },
    });
    this.createButton.addEventListener('click', () => this.openCreateModal());

    this.contentEl = this.rootEl.createDiv({ cls: 'claudian-plus-wr-content' });

    this.unsubscribe = options.coordinator.subscribe(() => {
      this.invalidateSection('skills');
    });

    void this.initialize();
  }

  dispose(): void {
    this.renderGeneration++;
    this.unsubscribe();
  }

  private async initialize(): Promise<void> {
    const generation = ++this.renderGeneration;
    this.updateChrome();
    this.renderLoading();

    this.providerIds = ProviderRegistry.getEnabledProviderIds(this.options.plugin.settings);
    await Promise.all(this.providerIds.map(async (providerId) => {
      try {
        await ProviderWorkspaceRegistry.ensureInitialized(
          this.options.plugin.providerHost,
          providerId,
          'settings-workspace-resources',
        );
      } catch {
        // A provider that fails to initialize contributes no rows.
      }
    }));
    if (generation !== this.renderGeneration) return;
    await this.renderSection();
    void this.prefetchTabCounts(this.renderGeneration);
  }

  private async prefetchTabCounts(generation: number): Promise<void> {
    await Promise.all(SECTIONS.map(async (section) => {
      if (this.rowCache.has(section)) return;
      try {
        const rows = await this.loadSectionRows(section);
        if (generation !== this.renderGeneration) return;
        this.rowCache.set(section, rows);
        this.updateTabCount(section, rows.length);
      } catch {
        // Defer error reporting until the user opens the tab.
      }
    }));
  }

  private updateTabCount(section: WorkspaceResourceSection, count: number): void {
    const badge = this.subTabCountEls.get(section);
    if (!badge) return;
    badge.setText(String(count));
    badge.toggleClass('claudian-plus-hidden', count <= 0);
  }

  private invalidateSection(section: WorkspaceResourceSection): void {
    this.rowCache.delete(section);
    if (this.activeSection === section) {
      void this.renderSection();
    }
  }

  private async renderSection(): Promise<void> {
    const generation = ++this.renderGeneration;
    this.updateChrome();

    let rows = this.rowCache.get(this.activeSection);
    if (!rows) {
      this.renderLoading();
      try {
        rows = await this.loadSectionRows(this.activeSection);
      } catch {
        if (generation !== this.renderGeneration) return;
        this.contentEl.empty();
        this.contentEl.createDiv({
          cls: 'claudian-plus-agent-skills-error',
          text: t('settings.workspaceResources.loadFailed'),
        });
        return;
      }
      if (generation !== this.renderGeneration) return;
      this.rowCache.set(this.activeSection, rows);
    }
    this.updateTabCount(this.activeSection, rows.length);
    this.renderRows();
  }

  private async loadSectionRows(section: WorkspaceResourceSection): Promise<WorkspaceResourceRow[]> {
    if (section !== 'skills') {
      return loadWorkspaceResources(this.providerIds, section);
    }

    const skillResult = await this.options.coordinator.list();
    this.sharedSkillDocs = new Map(skillResult.skills.map(skill => [skill.name, skill]));
    this.skillDiagnostics = skillResult.diagnostics;
    const rows = await loadWorkspaceResources(this.providerIds, 'skills', {
      loadSharedSkills: async () => skillResult,
    });
    for (const row of rows) {
      if (!row.key.startsWith(SHARED_SKILL_ROW_KEY_PREFIX)) continue;
      const doc = this.sharedSkillDocs.get(row.name);
      if (doc) {
        row.status = doc.scope === 'home' ? 'readonly' : 'available';
      }
    }
    return rows;
  }

  private updateChrome(): void {
    for (const [section, button] of this.subTabButtons) {
      button.toggleClass('claudian-plus-wr-subtab--active', section === this.activeSection);
    }
    this.searchInput.toggleClass('claudian-plus-wr-create--hidden', false);
    this.createButton.toggleClass('claudian-plus-wr-create--hidden', this.activeSection !== 'skills');
  }

  private renderLoading(): void {
    this.contentEl.empty();
    this.contentEl.createDiv({
      cls: 'claudian-plus-wr-loading',
      text: t('settings.workspaceResources.loading'),
    });
  }

  private renderRows(): void {
    const rows = this.rowCache.get(this.activeSection) ?? [];
    this.contentEl.empty();

    const filtered = filterWorkspaceResourceRows(rows, this.searchQuery);
    if (filtered.length === 0) {
      const query = this.searchQuery.trim();
      this.contentEl.createDiv({
        cls: 'claudian-plus-sp-empty-state',
        text: query
          ? t('settings.workspaceResources.noMatch', { query })
          : t(sectionCopyKey('empty.' + this.activeSection)),
      });
    } else {
      const listCard = this.contentEl.createDiv({ cls: 'claudian-plus-wr-list-card' });
      const list = listCard.createDiv({ cls: 'claudian-plus-sp-list claudian-plus-wr-list' });
      for (const row of filtered) {
        this.renderRow(list, row);
      }
    }

    if (this.activeSection === 'skills' && this.skillDiagnostics.length > 0) {
      this.renderDiagnostics();
    }
  }

  private renderRow(list: HTMLElement, row: WorkspaceResourceRow): void {
    const item = list.createDiv({ cls: 'claudian-plus-sp-item claudian-plus-wr-item' });
    const info = item.createDiv({ cls: 'claudian-plus-sp-info' });
    const header = info.createDiv({ cls: 'claudian-plus-sp-item-header claudian-plus-wr-item-header' });
    header.createSpan({ cls: 'claudian-plus-sp-item-name', text: row.name });

    for (const providerId of row.providerIds) {
      header.createSpan({
        cls: 'claudian-plus-slash-item-badge',
        text: ProviderRegistry.getProviderDisplayName(providerId),
      });
    }

    const sharedDoc = this.resolveSharedSkillDoc(row);
    if (sharedDoc) {
      const scope = sharedDoc.scope ?? 'vault';
      header.createSpan({
        cls: 'claudian-plus-slash-item-badge claudian-plus-sp-scope-badge claudian-plus-sp-scope-badge--' + scope,
        text: scope === 'home' ? 'home' : 'vault',
      });
    }

    header.createSpan({
      cls: 'claudian-plus-slash-item-badge claudian-plus-wr-status claudian-plus-wr-status--' + row.status,
      text: t(STATUS_COPY_KEYS[row.status]),
    });

    if (row.description) {
      info.createDiv({
        cls: 'claudian-plus-sp-item-desc claudian-plus-wr-item-desc',
        text: row.description,
        attr: { title: row.description },
      });
    }
    info.createDiv({
      cls: 'claudian-plus-wr-item-source',
      text: row.source,
      attr: { title: row.source },
    });

    if (sharedDoc && sharedDoc.scope !== 'home') {
      this.renderSkillActions(item, sharedDoc);
    }
  }

  private resolveSharedSkillDoc(row: WorkspaceResourceRow): AgentSkillDocument | null {
    if (this.activeSection !== 'skills') return null;
    if (!row.key.startsWith(SHARED_SKILL_ROW_KEY_PREFIX)) return null;
    return this.sharedSkillDocs.get(row.name) ?? null;
  }

  private renderSkillActions(item: HTMLElement, doc: AgentSkillDocument): void {
    const actions = item.createDiv({ cls: 'claudian-plus-sp-item-actions' });
    const editButton = actions.createEl('button', {
      cls: 'claudian-plus-settings-action-btn',
      attr: { 'aria-label': t('common.edit') },
    });
    setIcon(editButton, 'pencil');
    editButton.addEventListener('click', () => {
      const modal = new AgentSkillModal(this.options.app, doc, input => (
        this.options.coordinator.update(doc.name, doc.revision, input)
      ));
      modal.open();
    });
    const deleteButton = actions.createEl('button', {
      cls: 'claudian-plus-settings-action-btn claudian-plus-settings-delete-btn',
      attr: { 'aria-label': t('common.delete') },
    });
    setIcon(deleteButton, 'trash-2');
    deleteButton.addEventListener('click', () => {
      const modal = new AgentSkillDeleteModal(this.options.app, doc, () => (
        this.options.coordinator.trash(doc.name, doc.revision)
      ));
      modal.open();
    });
  }

  private renderDiagnostics(): void {
    const diagnostics = this.contentEl.createEl('details', {
      cls: 'claudian-plus-agent-skills-diagnostics',
    });
    const summary = diagnostics.createEl('summary', {
      cls: 'claudian-plus-agent-skills-diagnostics-summary',
    });
    const iconEl = summary.createSpan({
      cls: 'claudian-plus-agent-skills-diagnostics-icon',
      attr: { 'aria-hidden': 'true' },
    });
    setIcon(iconEl, 'alert-triangle');
    summary.createSpan({
      cls: 'claudian-plus-agent-skills-diagnostics-title',
      text: t('settings.agentSkills.diagnosticsSummary', {
        count: String(this.skillDiagnostics.length),
      }),
    });
    const chevronEl = summary.createSpan({
      cls: 'claudian-plus-agent-skills-diagnostics-chevron',
      attr: { 'aria-hidden': 'true' },
    });
    setIcon(chevronEl, 'chevron-right');

    const list = diagnostics.createDiv({ cls: 'claudian-plus-agent-skills-diagnostics-list' });
    for (const diagnostic of this.skillDiagnostics) {
      const item = list.createDiv({ cls: 'claudian-plus-agent-skills-diagnostic' });
      item.createEl('code', {
        cls: 'claudian-plus-agent-skills-diagnostic-path',
        text: diagnostic.directoryPath,
      });
      item.createSpan({
        cls: 'claudian-plus-agent-skills-diagnostic-message',
        text: diagnostic.message,
      });
    }
  }

  private openCreateModal(): void {
    if (this.activeSection !== 'skills') return;
    const modal = new AgentSkillModal(this.options.app, null, input => (
      this.options.coordinator.create(input)
    ));
    modal.open();
  }

}
