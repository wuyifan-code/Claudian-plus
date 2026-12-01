import { createMockEl } from '@test/helpers/mockElement';

import { SelectionController } from '@/features/chat/controllers/SelectionController';
import { hideSelectionHighlight, showSelectionHighlight } from '@/shared/components/SelectionHighlight';

jest.mock('@/shared/components/SelectionHighlight', () => ({
  showSelectionHighlight: jest.fn(),
  hideSelectionHighlight: jest.fn(),
}));

function createMockDOMRange(overrides: Partial<{
  startContainer: { isConnected: boolean };
  startOffset: number;
  endContainer: { isConnected: boolean };
  endOffset: number;
}> = {}) {
  const container = { isConnected: true };
  const range: any = {
    startContainer: container,
    startOffset: 0,
    endContainer: container,
    endOffset: 0,
    ...overrides,
  };
  range.cloneRange = jest.fn(() => range);
  return range;
}

function createMockDOMSelection(text: string, anchorNode: any, focusNode?: any, range?: any) {
  const resolvedRange = range ?? createMockDOMRange();
  return {
    toString: () => text,
    anchorNode,
    focusNode: focusNode ?? anchorNode,
    rangeCount: 1,
    getRangeAt: jest.fn(() => resolvedRange),
    removeAllRanges: jest.fn(),
    _range: resolvedRange,
  };
}

function createMockEventTarget() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const containedNodes = new Set<unknown>();
  const el: any = {
    ownerDocument: createMockEl().ownerDocument,
    addEventListener: jest.fn((event: string, listener: (...args: unknown[]) => void) => {
      const handlers = listeners.get(event) ?? new Set<(...args: unknown[]) => void>();
      handlers.add(listener);
      listeners.set(event, handlers);
    }),
    removeEventListener: jest.fn((event: string, listener: (...args: unknown[]) => void) => {
      listeners.get(event)?.delete(listener);
    }),
    trigger: (event: string, eventData: unknown = {}) => {
      listeners.get(event)?.forEach(handler => handler(eventData));
    },
    contains: jest.fn((node: unknown) => node === el || containedNodes.has(node)),
    addContainedNode: (node: unknown) => {
      containedNodes.add(node);
    },
  };
  return el;
}

function createMockContextTray() {
  return {
    setItems: jest.fn(),
    clearItems: jest.fn(),
  };
}

describe('SelectionController', () => {
  let controller: SelectionController;
  let app: any;
  let contextTray: ReturnType<typeof createMockContextTray>;
  let inputEl: any;
  let focusScopeEl: any;
  let editor: any;
  let editorView: any;
  let originalDocument: any;
  let originalCSS: any;

  function createMockDocument(extra: Record<string, any> = {}) {
    const docListeners = new Map<string, Set<(...args: unknown[]) => void>>();
    return {
      activeElement: null,
      addEventListener: jest.fn((event: string, listener: (...args: unknown[]) => void) => {
        const handlers = docListeners.get(event) ?? new Set<(...args: unknown[]) => void>();
        handlers.add(listener);
        docListeners.set(event, handlers);
      }),
      removeEventListener: jest.fn((event: string, listener: (...args: unknown[]) => void) => {
        docListeners.get(event)?.delete(listener);
      }),
      triggerSelectionChange: () => {
        docListeners.get('selectionchange')?.forEach(handler => handler());
        jest.advanceTimersByTime(80);
      },
      ...extra,
    };
  }

  function triggerSelectionUpdate() {
    (global as any).document.triggerSelectionChange?.();
  }

  beforeEach(() => {
    // Mock Highlight constructor for CSS Custom Highlight API tests
    (global as any).Highlight = jest.fn((...ranges: any[]) => ({ ranges }));
    originalCSS = (global as any).CSS;
    jest.useFakeTimers();
    (showSelectionHighlight as jest.Mock).mockClear();
    (hideSelectionHighlight as jest.Mock).mockClear();

    contextTray = createMockContextTray();
    inputEl = createMockEventTarget();
    focusScopeEl = createMockEventTarget();
    focusScopeEl.addContainedNode(inputEl);

    editorView = {
      id: 'editor-view',
      dom: createMockEventTarget(),
      state: { selection: { main: { head: 4 } } },
      dispatch: jest.fn(),
    };
    editor = {
      getSelection: jest.fn().mockReturnValue('selected text'),
      getCursor: jest.fn((which: 'from' | 'to') => {
        if (which === 'from') return { line: 0, ch: 0 };
        return { line: 0, ch: 4 };
      }),
      posToOffset: jest.fn((pos: { line: number; ch: number }) => pos.line * 100 + pos.ch),
      cm: editorView,
    };

    const workspaceListeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const view = { editor, getMode: () => 'source', file: { path: 'notes/test.md' } };
    app = {
      workspace: {
        getActiveViewOfType: jest.fn().mockReturnValue(view),
        on: jest.fn((event: string, cb: (...args: unknown[]) => void) => {
          const set = workspaceListeners.get(event) ?? new Set();
          set.add(cb);
          workspaceListeners.set(event, set);
          return { event, cb };
        }),
        offref: jest.fn((ref: { event: string; cb: (...args: unknown[]) => void }) => {
          workspaceListeners.get(ref.event)?.delete(ref.cb);
        }),
        trigger: (event: string, ...args: unknown[]) => {
          workspaceListeners.get(event)?.forEach(cb => cb(...args));
        },
      },
    };

    controller = new SelectionController(app, contextTray as any, inputEl, undefined, focusScopeEl);

    originalDocument = (global as any).document;
    (global as any).document = createMockDocument();
  });

  afterEach(() => {
    controller.stop();
    jest.useRealTimers();
    (global as any).document = originalDocument;
    (global as any).CSS = originalCSS;
    delete (global as any).Highlight;
  });

  it('captures selection and updates indicator', () => {
    controller.start();
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(true);
    expect(controller.getContext()).toEqual({
      notePath: 'notes/test.md',
      mode: 'selection',
      selectedText: 'selected text',
      lineCount: 1,
      startLine: 1,
    });
    expect(contextTray.setItems).toHaveBeenLastCalledWith('editor-selection', [
      expect.objectContaining({ label: '1 line selected' }),
    ]);
    expect(contextTray.setItems.mock.calls[0][1][0]).not.toHaveProperty('title');

    controller.showHighlight();
    expect(showSelectionHighlight).toHaveBeenCalledWith(editorView, 0, 4);
  });

  it('clears selection immediately when deselected without input handoff intent', () => {
    controller.start();
    triggerSelectionUpdate();

    editor.getSelection.mockReturnValue('');
    (global as any).document.activeElement = null;
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(false);
    expect(contextTray.clearItems).toHaveBeenCalledWith('editor-selection');
    expect(hideSelectionHighlight).toHaveBeenCalledWith(editorView);
  });

  it('clears a sticky selection from the tray remove action', () => {
    controller.start();
    triggerSelectionUpdate();

    const items = contextTray.setItems.mock.calls[0][1];
    items[0].onRemove();

    expect(controller.hasSelection()).toBe(false);
    expect(contextTray.clearItems).toHaveBeenCalledWith('editor-selection');
  });

  it('preserves selection when focus moves into the chat sidebar', () => {
    controller.start();
    triggerSelectionUpdate();
    expect(controller.hasSelection()).toBe(true);

    app.workspace.getActiveViewOfType.mockReturnValue(null);
    const sidebarButton = {};
    focusScopeEl.addContainedNode(sidebarButton);
    (global as any).document.activeElement = sidebarButton;
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(true);
    expect(contextTray.clearItems).not.toHaveBeenCalledWith('editor-selection');
  });

  it('preserves selection when a relocated composer outside tab content has focus', () => {
    const contentScopeEl = createMockEventTarget();
    const composerScopeEl = createMockEventTarget();
    composerScopeEl.addContainedNode(inputEl);
    controller = new SelectionController(
      app,
      contextTray as any,
      inputEl,
      undefined,
      [contentScopeEl, composerScopeEl],
    );

    controller.start();
    triggerSelectionUpdate();
    expect(controller.hasSelection()).toBe(true);

    app.workspace.getActiveViewOfType.mockReturnValue(null);
    (global as any).document.activeElement = inputEl;
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(true);
    expect(contextTray.clearItems).not.toHaveBeenCalledWith('editor-selection');
  });

  it('preserves selection when shared footer controls have focus', () => {
    const contentScopeEl = createMockEventTarget();
    const composerScopeEl = createMockEventTarget();
    const footerScopeEl = createMockEventTarget();
    const historyButton = {};
    footerScopeEl.addContainedNode(historyButton);
    controller = new SelectionController(
      app,
      contextTray as any,
      inputEl,
      undefined,
      [contentScopeEl, composerScopeEl, footerScopeEl],
    );

    controller.start();
    triggerSelectionUpdate();
    expect(controller.hasSelection()).toBe(true);

    app.workspace.getActiveViewOfType.mockReturnValue(null);
    (global as any).document.activeElement = historyButton;
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(true);
    expect(contextTray.clearItems).not.toHaveBeenCalledWith('editor-selection');
  });

  it('shows selection highlight when focus enters shared footer controls', () => {
    const footerScopeEl = createMockEventTarget();
    controller = new SelectionController(
      app,
      contextTray as any,
      inputEl,
      undefined,
      [focusScopeEl, footerScopeEl],
    );
    controller.start();
    triggerSelectionUpdate();
    (showSelectionHighlight as jest.Mock).mockClear();

    footerScopeEl.trigger('focusin', { relatedTarget: null });

    expect(showSelectionHighlight).toHaveBeenCalledWith(editorView, 0, 4);
  });

  it('does not re-show selection highlight when focus moves inside chat focus scopes', () => {
    const footerScopeEl = createMockEventTarget();
    const footerButton = {};
    footerScopeEl.addContainedNode(footerButton);
    controller = new SelectionController(
      app,
      contextTray as any,
      inputEl,
      undefined,
      [focusScopeEl, footerScopeEl],
    );
    controller.start();
    triggerSelectionUpdate();
    (showSelectionHighlight as jest.Mock).mockClear();

    focusScopeEl.trigger('focusin', { relatedTarget: footerButton });

    expect(showSelectionHighlight).not.toHaveBeenCalled();
  });

  it('shows fake highlight when focus moves to another sidebar control in edit mode', () => {
    controller.start();
    triggerSelectionUpdate();

    const sidebarButton = {};
    focusScopeEl.addContainedNode(sidebarButton);
    editorView.state.selection.main = { from: 0, to: 4, head: 4 };
    (global as any).document.activeElement = sidebarButton;

    controller.showHighlight();

    expect(showSelectionHighlight).toHaveBeenCalledWith(editorView, 0, 4);
    expect(hideSelectionHighlight).not.toHaveBeenCalled();
  });

  it('clears selection when focus leaves markdown and the chat sidebar is not focused', () => {
    controller.start();
    triggerSelectionUpdate();
    expect(controller.hasSelection()).toBe(true);

    app.workspace.getActiveViewOfType.mockReturnValue(null);
    (global as any).document.activeElement = null;
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(false);
    expect(contextTray.clearItems).toHaveBeenCalledWith('editor-selection');
    expect(hideSelectionHighlight).toHaveBeenCalledWith(editorView);
  });

  it('preserves selection when input focus arrives after a slow editor blur handoff', () => {
    controller.start();
    triggerSelectionUpdate();

    inputEl.trigger('pointerdown');
    editor.getSelection.mockReturnValue('');
    (global as any).document.activeElement = null;

    // Simulate delayed focus handoff under UI load.
    jest.advanceTimersByTime(1250);
    expect(controller.hasSelection()).toBe(true);

    (global as any).document.activeElement = inputEl;
    triggerSelectionUpdate();

    expect(controller.hasSelection()).toBe(true);
    expect(hideSelectionHighlight).not.toHaveBeenCalled();
  });

  it('clears selection after handoff grace expires when input never receives focus', () => {
    controller.start();
    triggerSelectionUpdate();

    inputEl.trigger('pointerdown');
    editor.getSelection.mockReturnValue('');
    (global as any).document.activeElement = null;

    jest.advanceTimersByTime(1250);
    expect(controller.hasSelection()).toBe(true);

    jest.advanceTimersByTime(750);
    expect(controller.hasSelection()).toBe(false);
    expect(hideSelectionHighlight).toHaveBeenCalledWith(editorView);
  });

  describe('Reading mode (preview)', () => {
    let readingView: any;
    let containerEl: any;

    beforeEach(() => {
      containerEl = {
        contains: jest.fn().mockReturnValue(true),
      };
      readingView = {
        editor,
        getMode: () => 'preview',
        file: { path: 'notes/reading.md' },
        containerEl,
      };
      app.workspace.getActiveViewOfType.mockReturnValue(readingView);
    });

    it('captures selection via document.getSelection() in reading mode', () => {
      const anchorNode = {};
      const mockSel = createMockDOMSelection('reading selection', anchorNode);
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(mockSel) });

      controller.start();
      triggerSelectionUpdate();

      expect(controller.hasSelection()).toBe(true);
      expect(controller.getContext()).toEqual({
        notePath: 'notes/reading.md',
        mode: 'selection',
        selectedText: 'reading selection',
        lineCount: 1,
      });
      expect(contextTray.setItems).toHaveBeenLastCalledWith('editor-selection', [
        expect.objectContaining({ label: '1 line selected' }),
      ]);
    });

    it('preserves raw reading mode text and omits line metadata', () => {
      const anchorNode = {};
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('  reading selection\nsecond line  ', anchorNode),
        ) });

      controller.start();
      triggerSelectionUpdate();

      expect(controller.getContext()).toEqual({
        notePath: 'notes/reading.md',
        mode: 'selection',
        selectedText: '  reading selection\nsecond line  ',
        lineCount: 2,
      });
      expect(contextTray.setItems).toHaveBeenLastCalledWith('editor-selection', [
        expect.objectContaining({ label: '2 lines selected' }),
      ]);
    });

    it('prefers native DOM selection in reading mode, falls back to CSS Highlight API when lost', () => {
      const anchorNode = {};
      const mockSel = createMockDOMSelection('reading selection', anchorNode);
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(mockSel) });
      const mockHighlights = { set: jest.fn(), delete: jest.fn() };
      (global as any).CSS = { highlights: mockHighlights };

      controller.start();
      triggerSelectionUpdate();

      controller.showHighlight();
      expect(mockHighlights.set).not.toHaveBeenCalled();

      const differentRange: any = {
        startContainer: {}, startOffset: 0,
        endContainer: {}, endOffset: 0,
      };
      (global as any).document.getSelection = jest.fn().mockReturnValue({
        rangeCount: 1,
        getRangeAt: () => differentRange,
      });
      controller.showHighlight();

      expect(showSelectionHighlight).not.toHaveBeenCalled();
      expect(mockHighlights.set).toHaveBeenCalledWith(
        'claudian-plus-selection',
        expect.any(Object),
      );
    });

    it('shows CSS highlight when focus moves to another sidebar control in reading mode', () => {
      const anchorNode = {};
      const mockSel = createMockDOMSelection('reading selection', anchorNode);
      const sidebarButton = {};
      focusScopeEl.addContainedNode(sidebarButton);
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(mockSel) });
      const mockHighlights = { set: jest.fn(), delete: jest.fn() };
      (global as any).CSS = { highlights: mockHighlights };

      controller.start();
      triggerSelectionUpdate();

      (global as any).document.activeElement = sidebarButton;
      controller.showHighlight();

      expect(mockHighlights.set).toHaveBeenCalledWith(
        'claudian-plus-selection',
        expect.any(Object),
      );
    });

    it('clears selection when deselected in reading mode', () => {
      const anchorNode = {};
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('reading selection', anchorNode),
        ) });

      controller.start();
      triggerSelectionUpdate();
      expect(controller.hasSelection()).toBe(true);

      (global as any).document.getSelection.mockReturnValue(
        createMockDOMSelection('', null),
      );
      triggerSelectionUpdate();

      expect(controller.hasSelection()).toBe(false);
      expect(contextTray.clearItems).toHaveBeenCalledWith('editor-selection');
    });

    it('preserves reading mode selection when input is focused', () => {
      const anchorNode = {};
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('reading selection', anchorNode),
        ) });

      controller.start();
      triggerSelectionUpdate();
      expect(controller.hasSelection()).toBe(true);

      (global as any).document.getSelection.mockReturnValue(
        createMockDOMSelection('', null),
      );
      (global as any).document.activeElement = inputEl;
      triggerSelectionUpdate();

      expect(controller.hasSelection()).toBe(true);
    });

    it('preserves reading mode selection when sidebar gets focus', () => {
      const anchorNode = {};
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('reading selection', anchorNode),
        ) });

      controller.start();
      triggerSelectionUpdate();
      expect(controller.hasSelection()).toBe(true);

      app.workspace.getActiveViewOfType.mockReturnValue(null);
      const sidebarButton = {};
      focusScopeEl.addContainedNode(sidebarButton);
      (global as any).document.activeElement = sidebarButton;
      triggerSelectionUpdate();

      expect(controller.hasSelection()).toBe(true);
      expect(contextTray.clearItems).not.toHaveBeenCalledWith('editor-selection');
    });

    it('clears CSS highlight when reading mode selection is deselected', () => {
      const anchorNode = {};
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('reading selection', anchorNode),
        ) });
      const mockHighlights = { set: jest.fn(), delete: jest.fn() };
      (global as any).CSS = { highlights: mockHighlights };

      controller.start();
      triggerSelectionUpdate();

      (global as any).document.getSelection.mockReturnValue(
        createMockDOMSelection('', null),
      );
      triggerSelectionUpdate();

      expect(mockHighlights.delete).toHaveBeenCalledWith('claudian-plus-selection');
    });

    it('skips CSS highlight for disconnected DOM ranges', () => {
      const anchorNode = {};
      const mockSel = createMockDOMSelection('reading selection', anchorNode);
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(mockSel) });

      controller.start();
      triggerSelectionUpdate();

      mockSel._range.startContainer.isConnected = false;
      const mockHighlights = { set: jest.fn(), delete: jest.fn() };
      (global as any).CSS = { highlights: mockHighlights };

      controller.showHighlight();
      expect(mockHighlights.set).not.toHaveBeenCalled();
    });

    it('refreshes preview ranges when the same text is reselected elsewhere', () => {
      const firstAnchorNode = {};
      const secondAnchorNode = {};
      const firstRange = createMockDOMRange({
        startContainer: { isConnected: true },
        endContainer: { isConnected: true },
        startOffset: 1,
        endOffset: 4,
      });
      const secondRange = createMockDOMRange({
        startContainer: { isConnected: true },
        endContainer: { isConnected: true },
        startOffset: 7,
        endOffset: 10,
      });
      let currentSelection = createMockDOMSelection('repeat', firstAnchorNode, undefined, firstRange);
      (global as any).document = createMockDocument({ getSelection: jest.fn(() => currentSelection) });
      const mockHighlights = { set: jest.fn(), delete: jest.fn() };
      (global as any).CSS = { highlights: mockHighlights };

      controller.start();
      triggerSelectionUpdate();

      currentSelection = createMockDOMSelection('repeat', secondAnchorNode, undefined, secondRange);
      triggerSelectionUpdate();

      (global as any).document.activeElement = inputEl;
      controller.showHighlight();

      expect(mockHighlights.set).toHaveBeenCalledWith(
        'claudian-plus-selection',
        { ranges: [secondRange] },
      );
    });

    it('ignores selection outside the view container', () => {
      containerEl.contains.mockReturnValue(false);
      const anchorNode = {};
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('outside selection', anchorNode),
        ) });

      controller.start();
      triggerSelectionUpdate();

      expect(controller.hasSelection()).toBe(false);
    });

    it('uses focusNode when anchorNode is outside the view container', () => {
      const anchorNode = {};
      const focusNode = {};
      containerEl.contains.mockImplementation((node: unknown) => node === focusNode);
      (global as any).document = createMockDocument({ getSelection: jest.fn().mockReturnValue(
          createMockDOMSelection('reading selection', anchorNode, focusNode),
        ) });

      controller.start();
      triggerSelectionUpdate();

      expect(controller.hasSelection()).toBe(true);
    });

    it('replaces source selection metadata when switching the same text into preview mode', () => {
      const sourceView = { editor, getMode: () => 'source', file: { path: 'notes/test.md' } };
      app.workspace.getActiveViewOfType.mockReturnValue(sourceView);

      controller.start();
      triggerSelectionUpdate();

      const previewAnchorNode = {};
      readingView.file.path = 'notes/test.md';
      app.workspace.getActiveViewOfType.mockReturnValue(readingView);
      (global as any).document.getSelection = jest.fn().mockReturnValue(
        createMockDOMSelection('selected text', previewAnchorNode),
      );
      (showSelectionHighlight as jest.Mock).mockClear();

      app.workspace.trigger('layout-change');
      controller.showHighlight();

      expect(controller.getContext()).toEqual({
        notePath: 'notes/test.md',
        mode: 'selection',
        selectedText: 'selected text',
        lineCount: 1,
      });
      expect(showSelectionHighlight).not.toHaveBeenCalled();
    });
  });


  it('does not register a background setInterval on start', () => {
    const intervalSpy = jest.spyOn(globalThis, 'setInterval');
    controller.start();
    expect(intervalSpy).not.toHaveBeenCalled();
    intervalSpy.mockRestore();
  });
});
