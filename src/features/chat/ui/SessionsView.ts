import { Menu, setIcon } from 'obsidian';

import { t } from '../../../i18n/i18n';
import { formatConversationTimestamp } from '../../../utils/date';
import type { FeatureHost } from '../../FeatureHost';
import { buildSessionSections, listSessionGroupNames } from './sessionSections';

export interface SessionItemData {
  id: string;
  title: string;
  createdAt: number;
  updatedAt?: number;
  lastResponseAt?: number;
  providerId?: string;
  preview?: string;
  searchText?: string;
  pinned?: boolean;
  group?: string;
}

export function sortSessions<T extends { createdAt: number; updatedAt?: number; lastResponseAt?: number }>(
  sessions: T[]
): T[] {
  return [...sessions].sort((a, b) => {
    const timeA = a.lastResponseAt ?? a.updatedAt ?? a.createdAt;
    const timeB = b.lastResponseAt ?? b.updatedAt ?? b.createdAt;
    return timeB - timeA;
  });
}

export function filterSessions<T extends { title: string; searchText?: string; preview?: string }>(
  sessions: T[],
  query: string
): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return sessions;
  return sessions.filter((s) => {
    if (s.title && s.title.toLowerCase().includes(q)) return true;
    if (s.searchText && s.searchText.toLowerCase().includes(q)) return true;
    if (s.preview && s.preview.toLowerCase().includes(q)) return true;
    return false;
  });
}

export interface SearchSnippetMatch {
  prefix: string;
  match: string;
  suffix: string;
}

export function extractSearchSnippet(
  text: string,
  query: string,
  maxLength = 100
): SearchSnippetMatch | null {
  if (!text || !query) return null;
  const lowerText = text.toLowerCase();
  const lowerQuery = query.toLowerCase();
  const matchIndex = lowerText.indexOf(lowerQuery);
  if (matchIndex === -1) return null;

  const matchLen = query.length;
  const contextBefore = Math.floor((maxLength - matchLen) / 2);
  let start = Math.max(0, matchIndex - Math.max(20, contextBefore));
  const end = Math.min(text.length, start + maxLength);

  if (end - start < maxLength && start > 0) {
    start = Math.max(0, end - maxLength);
  }

  const prefix = (start > 0 ? '… ' : '') + text.slice(start, matchIndex);
  const match = text.slice(matchIndex, matchIndex + matchLen);
  const suffix = text.slice(matchIndex + matchLen, end) + (end < text.length ? ' …' : '');

  return { prefix, match, suffix };
}

export function renderHighlightedSnippet(
  containerEl: HTMLElement,
  prefix: string,
  match: string,
  suffix: string
): void {
  containerEl.empty();
  if (prefix) {
    containerEl.appendText(prefix);
  }
  containerEl.createEl('mark', {
    cls: 'claudian-plus-search-match',
    text: match,
  });
  if (suffix) {
    containerEl.appendText(suffix);
  }
}

export interface OpenConversationActionOptions {
  searchQuery?: string;
  targetTurnId?: string;
}

export interface SessionsViewDeps {
  plugin: FeatureHost;
  getConversationList: () => SessionItemData[];
  onOpenConversation: (id: string, newTab?: boolean, options?: OpenConversationActionOptions) => void;
  onDeleteConversation: (id: string) => Promise<void>;
  onRenameConversation: (id: string, newTitle: string) => Promise<void>;
  onUpdateConversationMeta?: (id: string, updates: { pinned?: boolean; group?: string }) => Promise<void>;
  onCreateConversation?: () => void;
  getActiveConversationId?: () => string | null;
}

/**
 * SessionsView renders a first-class file-explorer style list of conversations.
 */
export class SessionsView {
  private containerEl: HTMLElement;
  private deps: SessionsViewDeps;
  private searchQuery = '';
  private searchInputEl: HTMLInputElement | null = null;
  private listEl: HTMLElement | null = null;
  private collapsedSections = new Set<string>();

  constructor(containerEl: HTMLElement, deps: SessionsViewDeps) {
    this.containerEl = containerEl;
    this.deps = deps;
    this.build();
  }

  private build(): void {
    this.containerEl.empty();
    this.containerEl.addClass('claudian-plus-sessions-view');

    // Header with quick new-chat action and search bar
    const searchHeader = this.containerEl.createDiv({ cls: 'claudian-plus-sessions-search-header' });
    if (this.deps.onCreateConversation) {
      const newBtn = searchHeader.createEl('button', {
        cls: 'claudian-plus-sessions-new-btn',
        attr: {
          type: 'button',
          'aria-label': t('chat.sessions.startFirst'),
        },
      });
      const iconEl = newBtn.createSpan({ cls: 'claudian-plus-sessions-new-icon' });
      setIcon(iconEl, 'plus');
      newBtn.createSpan({ text: t('chat.sessions.startFirst') });
      newBtn.addEventListener('click', () => {
        this.deps.onCreateConversation?.();
      });
    }
    const searchWrapper = searchHeader.createDiv({ cls: 'claudian-plus-sessions-search-wrapper' });

    const searchIcon = searchWrapper.createSpan({ cls: 'claudian-plus-sessions-search-icon' });
    setIcon(searchIcon, 'search');

    this.searchInputEl = searchWrapper.createEl('input', {
      type: 'text',
      cls: 'claudian-plus-sessions-search-input',
      placeholder: t('chat.sessions.searchPlaceholder'),
    });

    this.searchInputEl.addEventListener('input', () => {
      this.searchQuery = this.searchInputEl?.value ?? '';
      this.renderList();
    });

    // Session list container
    this.listEl = this.containerEl.createDiv({ cls: 'claudian-plus-sessions-list' });
    this.renderList();
  }

  renderList(): void {
    if (!this.listEl) return;
    this.listEl.empty();

    const rawList = this.deps.getConversationList();
    const sorted = sortSessions(rawList);
    const filtered = filterSessions(sorted, this.searchQuery);

    if (filtered.length === 0) {
      const emptyEl = this.listEl.createDiv({ cls: 'claudian-plus-sessions-empty' });
      const hasSearch = this.searchQuery.trim().length > 0;
      emptyEl.setText(hasSearch ? t('chat.sessions.noMatches') : t('chat.sessions.empty'));
      if (!hasSearch && this.deps.onCreateConversation) {
        const ctaBtn = emptyEl.createEl('button', {
          cls: 'claudian-plus-sessions-empty-cta',
          text: t('chat.sessions.startFirst'),
          attr: { type: 'button' },
        });
        ctaBtn.addEventListener('click', () => {
          this.deps.onCreateConversation?.();
        });
      }
      return;
    }

    const activeId = this.deps.getActiveConversationId?.();
    const hasSearch = this.searchQuery.trim().length > 0;
    const allGroups = listSessionGroupNames(sorted);
    const sections = buildSessionSections(filtered);

    for (const section of sections) {
      const isCollapsed = !hasSearch && this.collapsedSections.has(section.key);
      const headerBtn = this.listEl.createEl('button', {
        cls: ['claudian-plus-sessions-section-header', isCollapsed ? 'is-collapsed' : ''].filter(Boolean).join(' '),
        attr: {
          type: 'button',
          'aria-expanded': String(!isCollapsed),
        },
      });
      const chevronEl = headerBtn.createSpan({ cls: 'claudian-plus-sessions-section-chevron' });
      setIcon(chevronEl, isCollapsed ? 'chevron-right' : 'chevron-down');

      if (section.kind === 'pinned' || section.kind === 'group') {
        const kindIconEl = headerBtn.createSpan({ cls: 'claudian-plus-sessions-section-icon' });
        setIcon(kindIconEl, section.kind === 'pinned' ? 'pin' : 'folder');
      }

      headerBtn.createSpan({ cls: 'claudian-plus-sessions-section-label', text: section.label });
      headerBtn.createSpan({
        cls: 'claudian-plus-sessions-section-count',
        text: String(section.items.length),
      });

      headerBtn.addEventListener('click', () => {
        if (this.collapsedSections.has(section.key)) {
          this.collapsedSections.delete(section.key);
        } else {
          this.collapsedSections.add(section.key);
        }
        this.renderList();
      });

      if (!isCollapsed) {
        for (const session of section.items) {
          this.renderSessionRow(this.listEl, session, session.id === activeId, allGroups);
        }
      }
    }
  }

  private renderSessionRow(
    container: HTMLElement,
    session: SessionItemData,
    isActive: boolean,
    existingGroups: readonly string[] = [],
  ): HTMLElement {
    const row = container.createDiv({
      cls: [
        'claudian-plus-session-row',
        isActive ? 'is-active' : '',
        session.pinned ? 'is-pinned' : '',
      ].filter(Boolean).join(' '),
    });

    // Provider / Message icon
    const iconEl = row.createSpan({ cls: 'claudian-plus-session-icon' });
    setIcon(iconEl, session.pinned ? 'pin' : isActive ? 'message-square-dot' : 'message-square');

    // Content container (Title + relative time + preview)
    const contentEl = row.createDiv({ cls: 'claudian-plus-session-content' });

    const titleRow = contentEl.createDiv({ cls: 'claudian-plus-session-title-row' });
    const titleEl = titleRow.createSpan({
      cls: 'claudian-plus-session-title',
      text: session.title || t('chat.sessions.untitled'),
    });

    const timeEl = titleRow.createSpan({ cls: 'claudian-plus-session-time' });
    const timestamp = session.lastResponseAt ?? session.updatedAt ?? session.createdAt;
    timeEl.setText(formatConversationTimestamp(timestamp));

    const previewEl = contentEl.createDiv({ cls: 'claudian-plus-session-preview' });
    const trimmedQuery = this.searchQuery.trim();
    if (trimmedQuery) {
      const sourceText = session.searchText || session.preview || '';
      const snippet = extractSearchSnippet(sourceText, trimmedQuery);
      if (snippet) {
        renderHighlightedSnippet(previewEl, snippet.prefix, snippet.match, snippet.suffix);
      } else if (session.preview) {
        previewEl.setText(session.preview);
      } else {
        previewEl.remove();
      }
    } else if (session.preview) {
      previewEl.setText(session.preview);
    } else {
      previewEl.remove();
    }

    // Actions on hover
    const actionsEl = row.createDiv({ cls: 'claudian-plus-session-actions' });

    const newTabBtn = actionsEl.createEl('button', {
      cls: 'claudian-plus-session-action-btn',
      attr: { 'aria-label': t('chat.sessions.openInNewTab') },
    });
    setIcon(newTabBtn, 'square-plus');
    newTabBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const q = this.searchQuery.trim();
      if (q) {
        this.deps.onOpenConversation(session.id, true, { searchQuery: q });
      } else {
        this.deps.onOpenConversation(session.id, true);
      }
    });

    const renameBtn = actionsEl.createEl('button', {
      cls: 'claudian-plus-session-action-btn',
      attr: { 'aria-label': t('chat.sessions.renameSession') },
    });
    setIcon(renameBtn, 'pencil');
    renameBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.showInlineRename(row, session, titleEl);
    });

    const deleteBtn = actionsEl.createEl('button', {
      cls: 'claudian-plus-session-action-btn claudian-plus-session-delete-btn',
      attr: { 'aria-label': t('chat.sessions.deleteSession') },
    });
    setIcon(deleteBtn, 'trash-2');
    deleteBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.deps.onDeleteConversation(session.id).then(() => this.renderList());
    });

    // Row click -> open in current tab
    row.addEventListener('click', () => {
      const q = this.searchQuery.trim();
      if (q) {
        this.deps.onOpenConversation(session.id, false, { searchQuery: q });
      } else {
        this.deps.onOpenConversation(session.id, false);
      }
    });

    // Context menu
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const menu = new Menu();
      menu.addItem((item) =>
        item.setTitle(t('chat.sessions.openInCurrentTab')).onClick(() => {
          const q = this.searchQuery.trim();
          if (q) {
        this.deps.onOpenConversation(session.id, false, { searchQuery: q });
      } else {
        this.deps.onOpenConversation(session.id, false);
      }
        })
      );
      menu.addItem((item) =>
        item.setTitle(t('chat.sessions.openInNewTab')).onClick(() => {
          const q = this.searchQuery.trim();
          if (q) {
        this.deps.onOpenConversation(session.id, true, { searchQuery: q });
      } else {
        this.deps.onOpenConversation(session.id, true);
      }
        })
      );
      if (this.deps.onUpdateConversationMeta) {
        const updateMeta = this.deps.onUpdateConversationMeta;
        menu.addItem((item) =>
          item
            .setTitle(session.pinned ? t('chat.sessions.unpin') : t('chat.sessions.pin'))
            .setIcon(session.pinned ? 'pin-off' : 'pin')
            .onClick(() => {
              void updateMeta(session.id, { pinned: !session.pinned }).then(() => this.renderList());
            })
        );
        for (const groupName of existingGroups) {
          if (groupName === session.group?.trim()) {
            continue;
          }
          menu.addItem((item) =>
            item
              .setTitle(`${t('chat.sessions.moveToGroup')}: ${groupName}`)
              .setIcon('folder')
              .onClick(() => {
                void updateMeta(session.id, { group: groupName }).then(() => this.renderList());
              })
          );
        }
        menu.addItem((item) =>
          item
            .setTitle(t('chat.sessions.newGroup'))
            .setIcon('folder-plus')
            .onClick(() => {
              this.showInlineGroupInput(row, session, titleEl);
            })
        );
        if (session.group?.trim()) {
          menu.addItem((item) =>
            item
              .setTitle(t('chat.sessions.removeFromGroup'))
              .setIcon('folder-minus')
              .onClick(() => {
                void updateMeta(session.id, { group: '' }).then(() => this.renderList());
              })
          );
        }
      }
      menu.addItem((item) =>
        item.setTitle(t('chat.sessions.rename')).onClick(() => {
          this.showInlineRename(row, session, titleEl);
        })
      );
      menu.addItem((item) =>
        item.setTitle(t('chat.sessions.delete')).onClick(() => {
          void this.deps.onDeleteConversation(session.id).then(() => this.renderList());
        })
      );
      menu.showAtMouseEvent(e);
    });

    return row;
  }

  private showInlineRename(
    row: HTMLElement,
    session: SessionItemData,
    titleEl: HTMLElement
  ): void {
    const input = row.createEl('input', {
      cls: 'claudian-plus-session-rename-input',
      type: 'text',
      value: session.title,
    });

    titleEl.replaceWith(input);
    input.focus();
    input.select();

    const finish = async () => {
      const newTitle = input.value.trim() || session.title;
      await this.deps.onRenameConversation(session.id, newTitle);
      this.renderList();
    };

    input.addEventListener('blur', () => {
      void finish();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        input.blur();
      } else if (e.key === 'Escape') {
        input.value = session.title;
        input.blur();
      }
    });
  }

  private showInlineGroupInput(
    row: HTMLElement,
    session: SessionItemData,
    titleEl: HTMLElement,
  ): void {
    const updateMeta = this.deps.onUpdateConversationMeta;
    if (!updateMeta) return;

    const input = row.createEl('input', {
      cls: 'claudian-plus-session-rename-input',
      type: 'text',
      value: session.group ?? '',
      attr: { placeholder: t('chat.sessions.groupPlaceholder') },
    });

    titleEl.replaceWith(input);
    input.focus();
    input.select();

    let finished = false;
    let cancelled = false;
    const finish = async () => {
      if (finished) return;
      finished = true;
      const nextGroup = input.value.trim();
      if (!cancelled && nextGroup) {
        await updateMeta(session.id, { group: nextGroup });
      }
      this.renderList();
    };

    input.addEventListener('blur', () => {
      void finish();
    });

    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        input.blur();
      } else if (e.key === 'Escape') {
        cancelled = true;
        input.blur();
      }
    });
  }

  destroy(): void {
    this.containerEl.empty();
    this.containerEl.removeClass('claudian-plus-sessions-view');
  }
}
