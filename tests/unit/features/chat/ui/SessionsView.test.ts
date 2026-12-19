import { createMockEl } from '@test/helpers/mockElement';

import { buildSessionSections, listSessionGroupNames } from '@/features/chat/ui/sessionSections';
import { extractSearchSnippet, filterSessions, renderHighlightedSnippet, SessionsView, sortSessions } from '@/features/chat/ui/SessionsView';

describe('SessionsView', () => {
  describe('sortSessions', () => {
    it('sorts sessions by last activity descending (lastResponseAt > updatedAt > createdAt)', () => {
      const s1 = { id: 's1', title: 'Old session', createdAt: 1000, lastResponseAt: 2000 };
      const s2 = { id: 's2', title: 'Recent session', createdAt: 1500, lastResponseAt: 5000 };
      const s3 = { id: 's3', title: 'Mid session', createdAt: 1200, updatedAt: 3000 };

      const sorted = sortSessions([s1, s2, s3]);
      expect(sorted.map(s => s.id)).toEqual(['s2', 's3', 's1']);
    });
  });

  describe('filterSessions', () => {
    it('filters sessions by title case-insensitively', () => {
      const s1 = { id: 's1', title: 'Optimize Algorithm' };
      const s2 = { id: 's2', title: 'Refactor UI' };
      const s3 = { id: 's3', title: 'Write Tests' };

      const filtered = filterSessions([s1, s2, s3], 'opt');
      expect(filtered.map(s => s.id)).toEqual(['s1']);
    });

    it('filters sessions by searchText or preview', () => {
      const s1 = { id: 's1', title: 'Session 1', preview: 'Discussing vector embeddings' };
      const s2 = { id: 's2', title: 'Session 2', searchText: 'Implementing AST parser' };

      const filteredEmbeddings = filterSessions([s1, s2], 'embeddings');
      expect(filteredEmbeddings.map(s => s.id)).toEqual(['s1']);

      const filteredParser = filterSessions([s1, s2], 'parser');
      expect(filteredParser.map(s => s.id)).toEqual(['s2']);
    });

    it('returns all sessions if query is empty or whitespace', () => {
      const s1 = { id: 's1', title: 'Session 1' };
      const s2 = { id: 's2', title: 'Session 2' };

      expect(filterSessions([s1, s2], '')).toEqual([s1, s2]);
      expect(filterSessions([s1, s2], '   ')).toEqual([s1, s2]);
    });
  });

  describe('DOM rendering and interaction', () => {
    let containerEl: any;
    let mockOnOpenConversation: jest.Mock;
    let mockOnDeleteConversation: jest.Mock;
    let mockOnRenameConversation: jest.Mock;
    let mockPlugin: any;

    beforeEach(() => {
      containerEl = createMockEl();
      mockOnOpenConversation = jest.fn();
      mockOnDeleteConversation = jest.fn().mockResolvedValue(undefined);
      mockOnRenameConversation = jest.fn().mockResolvedValue(undefined);
      mockPlugin = {
        deleteConversation: mockOnDeleteConversation,
        renameConversation: mockOnRenameConversation,
      };
    });

    it('renders search bar and session rows', () => {
      const sessions = [
        { id: 's-1', title: 'Alpha session', preview: 'Alpha preview text', createdAt: 1000, updatedAt: Date.now() - 1000 },
        { id: 's-2', title: 'Beta session', preview: 'Beta preview text', createdAt: 2000, updatedAt: Date.now() - 5000 },
      ];

      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => sessions,
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
      });

      const searchInput = containerEl.querySelector('.claudian-plus-sessions-search-input');
      expect(searchInput).not.toBeNull();

      const rows = containerEl.querySelectorAll('.claudian-plus-session-row');
      expect(rows.length).toBe(2);

      // Clicking row triggers onOpenConversation
      rows[0].click();
      expect(mockOnOpenConversation).toHaveBeenCalledWith('s-1', false);

      view.destroy();
    });

    it('renders a top new-chat button when onCreateConversation is provided', () => {
      const onCreateConversation = jest.fn();
      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => [
          { id: 's-1', title: 'Alpha session', createdAt: 1000, updatedAt: Date.now() - 1000 },
        ],
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
        onCreateConversation,
      });

      const newBtn = containerEl.querySelector('.claudian-plus-sessions-new-btn') as any;
      expect(newBtn).not.toBeNull();
      newBtn.click();
      expect(onCreateConversation).toHaveBeenCalledTimes(1);

      view.destroy();
    });

    it('displays empty state with primary CTA when no sessions are available', () => {
      const onCreateConversation = jest.fn();
      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => [],
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
        onCreateConversation,
      });

      const emptyEl = containerEl.querySelector('.claudian-plus-sessions-empty');
      expect(emptyEl).not.toBeNull();
      expect(emptyEl?.textContent).toContain('No chat sessions yet');

      const ctaBtn = containerEl.querySelector('.claudian-plus-sessions-empty-cta') as any;
      expect(ctaBtn).not.toBeNull();
      ctaBtn.click();
      expect(onCreateConversation).toHaveBeenCalledTimes(1);

      view.destroy();
    });

    it('groups sessions into pinned, custom sections, and time buckets and toggles collapse', () => {
      const now = new Date(2026, 11, 19, 15, 0, 0).getTime();
      const sessions = [
        { id: 's-pin', title: 'Pinned chat', createdAt: now - 40 * 86_400_000, pinned: true, group: 'Writing' },
        { id: 's-work', title: 'Work chat', createdAt: now - 10 * 86_400_000, group: 'Writing' },
        { id: 's-today', title: 'Today chat', createdAt: now - 3600_000 },
        { id: 's-yday', title: 'Yesterday chat', createdAt: new Date(2026, 11, 18, 12, 0, 0).getTime() },
        { id: 's-week', title: 'Week chat', createdAt: now - 4 * 86_400_000 },
        { id: 's-month', title: 'Month chat', createdAt: now - 14 * 86_400_000 },
        { id: 's-old', title: 'Old chat', createdAt: now - 45 * 86_400_000 },
      ];

      const sections = buildSessionSections(sessions, now);
      expect(sections.map(s => s.key)).toEqual([
        'pinned',
        'group:Writing',
        'time:today',
        'time:yesterday',
        'time:week',
        'time:month',
        'time:older',
      ]);
      expect(listSessionGroupNames(sessions)).toEqual(['Writing']);

      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => sessions,
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
        onUpdateConversationMeta: jest.fn().mockResolvedValue(undefined),
      });

      const headers = containerEl.querySelectorAll('.claudian-plus-sessions-section-header');
      expect(headers.length).toBeGreaterThanOrEqual(2);
      const pinnedHeader = headers[0] as any;
      expect(pinnedHeader.getAttribute('aria-expanded')).toBe('true');

      pinnedHeader.click();
      const updatedHeaders = containerEl.querySelectorAll('.claudian-plus-sessions-section-header');
      expect((updatedHeaders[0] as any).getAttribute('aria-expanded')).toBe('false');
      expect(containerEl.querySelectorAll('.claudian-plus-session-row').length).toBe(sessions.length - 1);

      view.destroy();
    });

    it('offers pin and section actions in context menu when onUpdateConversationMeta is wired', async () => {
      const obsidian = await import('obsidian');
      const MenuCtor = obsidian.Menu as unknown as { instances: any[] };
      MenuCtor.instances.length = 0;

      const onUpdateConversationMeta = jest.fn().mockResolvedValue(undefined);
      const sessions = [
        { id: 's-1', title: 'Alpha session', createdAt: Date.now(), group: 'Work' },
      ];

      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => sessions,
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
        onUpdateConversationMeta,
      });

      const row = containerEl.querySelector('.claudian-plus-session-row') as any;
      row.dispatchEvent('contextmenu', { preventDefault: jest.fn() });
      const menu = MenuCtor.instances[MenuCtor.instances.length - 1];
      const titles = menu.items.map((item: any) => item.title);
      expect(titles).toContain('Pin');
      expect(titles).toContain('New section...');
      expect(titles).toContain('Remove from section');

      const pinItem = menu.items.find((item: any) => item.title === 'Pin');
      pinItem.clickHandler();
      await Promise.resolve();
      expect(onUpdateConversationMeta).toHaveBeenCalledWith('s-1', { pinned: true });

      view.destroy();
    });

  describe('extractSearchSnippet', () => {
    it('returns null if text or query is empty', () => {
      expect(extractSearchSnippet('', 'test')).toBeNull();
      expect(extractSearchSnippet('some text', '')).toBeNull();
    });

    it('returns null if query is not found in text', () => {
      expect(extractSearchSnippet('Hello world', 'nonexistent')).toBeNull();
    });

    it('extracts prefix, match, and suffix around match', () => {
      const text = 'The quick brown fox jumps over the lazy dog';
      const snippet = extractSearchSnippet(text, 'brown fox', 30);
      expect(snippet).not.toBeNull();
      expect(snippet?.match).toBe('brown fox');
      expect(snippet?.prefix).toContain('quick ');
      expect(snippet?.suffix).toContain(' jumps');
    });

    it('preserves case of matched text from original text', () => {
      const text = 'User wants to Optimize Algorithm performance';
      const snippet = extractSearchSnippet(text, 'optimize', 40);
      expect(snippet).not.toBeNull();
      expect(snippet?.match).toBe('Optimize');
    });
  });

  describe('renderHighlightedSnippet', () => {
    it('renders prefix, mark with class, and suffix into container', () => {
      const container = createMockEl('div');
      renderHighlightedSnippet(container, 'prefix ', 'MATCH', ' suffix');

      const mark = container.querySelector('.claudian-plus-search-match');
      expect(mark).not.toBeNull();
      expect(mark?.tagName?.toLowerCase()).toBe('mark');
      expect(mark?.textContent).toBe('MATCH');
    });
  });

  describe('Search highlighting and navigation', () => {
    let containerEl: any;
    let mockOnOpenConversation: jest.Mock;
    let mockOnDeleteConversation: jest.Mock;
    let mockOnRenameConversation: jest.Mock;
    let mockPlugin: any;

    beforeEach(() => {
      containerEl = createMockEl();
      mockOnOpenConversation = jest.fn();
      mockOnDeleteConversation = jest.fn().mockResolvedValue(undefined);
      mockOnRenameConversation = jest.fn().mockResolvedValue(undefined);
      mockPlugin = {
        deleteConversation: mockOnDeleteConversation,
        renameConversation: mockOnRenameConversation,
      };
    });

    it('renders highlighted snippet in preview when search query matches searchText', () => {
      const sessions = [
        {
          id: 's-search',
          title: 'Search Session',
          searchText: 'User asked about machine learning algorithms in deep neural nets',
          createdAt: 1000,
        },
      ];

      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => sessions,
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
      });

      const searchInput = containerEl.querySelector('.claudian-plus-sessions-search-input');
      expect(searchInput).not.toBeNull();
      searchInput.value = 'learning';
      searchInput.dispatchEvent('input');

      const markEl = containerEl.querySelector('.claudian-plus-search-match');
      expect(markEl).not.toBeNull();
      expect(markEl?.textContent).toBe('learning');

      const row = containerEl.querySelector('.claudian-plus-session-row');
      row.click();
      expect(mockOnOpenConversation).toHaveBeenCalledWith('s-search', false, { searchQuery: 'learning' });

      view.destroy();
    });

    it('passes searchQuery when opening in new tab from action button', () => {
      const sessions = [
        {
          id: 's-search-2',
          title: 'Session 2',
          searchText: 'Testing unit test snippets',
          createdAt: 1000,
        },
      ];

      const view = new SessionsView(containerEl, {
        plugin: mockPlugin,
        getConversationList: () => sessions,
        onOpenConversation: mockOnOpenConversation,
        onDeleteConversation: mockOnDeleteConversation,
        onRenameConversation: mockOnRenameConversation,
      });

      const searchInput = containerEl.querySelector('.claudian-plus-sessions-search-input');
      searchInput.value = 'unit test';
      searchInput.dispatchEvent('input');

      const newTabBtn = containerEl.querySelector('.claudian-plus-session-action-btn');
      newTabBtn.click();
      expect(mockOnOpenConversation).toHaveBeenCalledWith('s-search-2', true, { searchQuery: 'unit test' });

      view.destroy();
    });
  });

  });
});
