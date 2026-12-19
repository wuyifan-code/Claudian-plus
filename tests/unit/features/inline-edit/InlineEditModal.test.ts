import { createMockEl } from '@test/helpers/mockElement';
import type { App, Editor, MarkdownView } from 'obsidian';

import { InlineEditModal, type InlineEditModelOption } from '@/features/inline-edit/InlineEditModal';
import type { InlineEditService } from '@/features/inline-edit/InlineEditService';
import type { EditorSelectionContext } from '@/utils/editor';

describe('InlineEditModal', () => {
  let mockApp: App;
  let mockEditor: jest.Mocked<Editor>;
  let mockView: MarkdownView;
  let mockService: jest.Mocked<InlineEditService>;

  beforeEach(() => {
    mockApp = {} as unknown as App;
    mockEditor = {
      getSelection: jest.fn().mockReturnValue('original code'),
      replaceSelection: jest.fn(),
      replaceRange: jest.fn(),
      getCursor: jest.fn().mockReturnValue({ line: 5, ch: 10 }),
    } as unknown as jest.Mocked<Editor>;

    mockView = {
      file: { path: 'Notes/Test.md' },
    } as unknown as MarkdownView;

    mockService = {
      generateEdit: jest.fn(),
    } as unknown as jest.Mocked<InlineEditService>;
  });

  function createModal(
    context?: EditorSelectionContext,
    overrides?: {
      modelOptions?: InlineEditModelOption[];
      initialModel?: string;
      onModelChange?: (model: string) => void;
    },
  ): InlineEditModal {
    const modal = new InlineEditModal({
      app: mockApp,
      editor: mockEditor,
      view: mockView,
      service: mockService,
      context,
      modelOptions: overrides?.modelOptions,
      initialModel: overrides?.initialModel,
      onModelChange: overrides?.onModelChange,
    });
    (modal as any).contentEl = createMockEl();
    (modal as any).close = jest.fn();
    return modal;
  }

  it('renders input area and context badge for selection', () => {
    const context: EditorSelectionContext = {
      notePath: 'Notes/Test.md',
      mode: 'selection',
      selectedText: 'console.log("hello");',
      lineCount: 3,
      startLine: 1,
    };

    const modal = createModal(context);
    InlineEditModal.prototype.onOpen.call(modal);

    const input = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-input');
    expect(input).not.toBeNull();

    const badge = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-context-badge');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('3');
  });

  it('renders input area and cursor badge when mode is cursor', () => {
    const context: EditorSelectionContext = {
      notePath: 'Notes/Test.md',
      mode: 'cursor',
      startLine: 5,
    };

    const modal = createModal(context);
    InlineEditModal.prototype.onOpen.call(modal);

    const badge = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-context-badge');
    expect(badge).not.toBeNull();
    expect(badge.textContent).toContain('Cursor insertion point');
  });

  it('generates diff and renders diff lines on submission', async () => {
    mockService.generateEdit.mockResolvedValueOnce({
      originalText: 'line 1',
      replacementText: 'line 1 updated',
      diffLines: [
        { type: 'delete', text: 'line 1' },
        { type: 'insert', text: 'line 1 updated' },
      ],
    });

    const modal = createModal();
    InlineEditModal.prototype.onOpen.call(modal);

    const input = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-input');
    input.value = 'update line 1';

    // Simulate Enter key on input to start generation
    input.dispatchEvent({ type: 'keydown', key: 'Enter', shiftKey: false });

    // Allow promise tick
    await Promise.resolve();
    await Promise.resolve();

    expect(mockService.generateEdit).toHaveBeenCalledWith(
      expect.objectContaining({
        instruction: 'update line 1',
      }),
      expect.anything()
    );

    const diffLines = (modal as any).contentEl.querySelectorAll('.claudian-plus-diff-line');
    expect(diffLines.length).toBe(2);
  });

  it('applies replacement to editor when accepted for selection mode', () => {
    const context: EditorSelectionContext = {
      notePath: 'Notes/Test.md',
      mode: 'selection',
      selectedText: 'old text',
    };

    const modal = createModal(context);
    (modal as any).currentResult = {
      originalText: 'old text',
      replacementText: 'new text',
      diffLines: [],
    };

    modal.acceptAndApply();

    expect(mockEditor.replaceSelection).toHaveBeenCalledWith('new text');
    expect((modal as any).close).toHaveBeenCalled();
  });

  it('applies replacement with exact selectionRange when present', () => {
    const context: EditorSelectionContext = {
      notePath: 'Notes/Test.md',
      mode: 'selection',
      selectedText: 'old text',
      selectionRange: {
        from: { line: 2, ch: 0 },
        to: { line: 2, ch: 8 },
      },
    };

    const modal = createModal(context);
    (modal as any).currentResult = {
      originalText: 'old text',
      replacementText: 'new text',
      diffLines: [],
    };

    modal.acceptAndApply();

    expect(mockEditor.replaceRange).toHaveBeenCalledWith('new text', { line: 2, ch: 0 }, { line: 2, ch: 8 });
    expect((modal as any).close).toHaveBeenCalled();
  });

  it('handles Mod+Enter keydown to accept preview', () => {
    const modal = createModal();
    InlineEditModal.prototype.onOpen.call(modal);

    const input = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-input');
    (modal as any).currentResult = {
      originalText: 'old text',
      replacementText: 'accepted text',
      diffLines: [],
    };

    const acceptSpy = jest.spyOn(modal, 'acceptAndApply');
    input.dispatchEvent({ type: 'keydown', key: 'Enter', ctrlKey: true });

    expect(acceptSpy).toHaveBeenCalled();
  });

  it('aborts and closes without modifying editor when rejected', () => {
    const modal = createModal();
    const abortSpy = jest.fn();
    (modal as any).abortController = { abort: abortSpy };

    modal.rejectAndClose();

    expect(abortSpy).toHaveBeenCalled();
    expect(mockEditor.replaceSelection).not.toHaveBeenCalled();
    expect(mockEditor.replaceRange).not.toHaveBeenCalled();
    expect((modal as any).close).toHaveBeenCalled();
  });

  it('coalesces streaming interim diff renders behind requestAnimationFrame', async () => {
    const rafCallbacks: FrameRequestCallback[] = [];
    const modal = createModal();
    InlineEditModal.prototype.onOpen.call(modal);
    const ownerWin = (modal as any).diffContainerEl.ownerDocument.defaultView;
    const origRaf = ownerWin.requestAnimationFrame;
    ownerWin.requestAnimationFrame = jest.fn((cb: FrameRequestCallback) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });

    try {
      let resolveGenerate!: (value: any) => void;
      mockService.generateEdit.mockImplementationOnce(async (_req, opts) => {
        opts?.onChunk?.({
          originalText: 'a',
          replacementText: 'b',
          diffLines: [{ type: 'insert', text: 'b' }],
        });
        opts?.onChunk?.({
          originalText: 'a',
          replacementText: 'c',
          diffLines: [{ type: 'insert', text: 'c' }],
        });
        return new Promise((resolve) => {
          resolveGenerate = resolve;
        });
      });

      const input = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-input');
      input.value = 'edit';
      const pendingPromise = (modal as any).startGeneration();

      expect(ownerWin.requestAnimationFrame).toHaveBeenCalledTimes(1);
      expect((modal as any).contentEl.querySelectorAll('.claudian-plus-diff-line')).toHaveLength(0);

      rafCallbacks[0](0);
      expect((modal as any).contentEl.querySelectorAll('.claudian-plus-diff-line')).toHaveLength(1);
      expect((modal as any).contentEl.querySelector('.claudian-plus-diff-text')?.textContent).toBe('c');

      resolveGenerate({
        originalText: 'a',
        replacementText: 'final',
        diffLines: [{ type: 'insert', text: 'final' }],
      });
      await pendingPromise;
      expect((modal as any).contentEl.querySelector('.claudian-plus-diff-text')?.textContent).toBe('final');
    } finally {
      ownerWin.requestAnimationFrame = origRaf;
    }
  });

  it('renders model selector options and forwards selected model to generateEdit', async () => {
    const onModelChange = jest.fn();
    const modal = createModal(undefined, {
      modelOptions: [
        { value: 'gpt-5', label: 'GPT-5', group: 'codex' },
        { value: 'claude-sonnet', label: 'Claude Sonnet', group: 'claude' },
      ],
      initialModel: 'gpt-5',
      onModelChange,
    });
    InlineEditModal.prototype.onOpen.call(modal);

    const selectEl = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-model-select');
    expect(selectEl).not.toBeNull();
    expect(selectEl.value).toBe('gpt-5');

    selectEl.value = 'claude-sonnet';
    selectEl.dispatchEvent({ type: 'change' });
    expect(onModelChange).toHaveBeenCalledWith('claude-sonnet');

    mockService.generateEdit.mockResolvedValue({
      originalText: 'original code',
      replacementText: 'edited code',
      diffLines: [
        { type: 'delete', text: 'original code' },
        { type: 'insert', text: 'edited code' },
      ],
    });

    const input = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-input');
    input.value = 'improve';
    await (modal as any).startGeneration();

    expect(mockService.generateEdit).toHaveBeenCalledWith(
      expect.objectContaining({ model: 'claude-sonnet' }),
      expect.any(Object),
    );
  });

  it('supports per-hunk keep/skip toggles and applies partial diff replacement', async () => {
    mockService.generateEdit.mockResolvedValue({
      originalText: 'alpha\nmid\nomega',
      replacementText: 'ALPHA\nmid\nOMEGA',
      diffLines: [
        { type: 'delete', text: 'alpha' },
        { type: 'insert', text: 'ALPHA' },
        { type: 'equal', text: 'mid' },
        { type: 'delete', text: 'omega' },
        { type: 'insert', text: 'OMEGA' },
      ],
    });

    const modal = createModal({
      notePath: 'Notes/Test.md',
      mode: 'selection',
      selectedText: 'alpha\nmid\nomega',
      lineCount: 3,
      selectionRange: { from: { line: 0, ch: 0 }, to: { line: 2, ch: 5 } },
    });
    InlineEditModal.prototype.onOpen.call(modal);

    const input = (modal as any).contentEl.querySelector('.claudian-plus-inline-edit-input');
    input.value = 'uppercase ends';
    await (modal as any).startGeneration();

    const toggles = (modal as any).contentEl.querySelectorAll('.claudian-plus-diff-hunk-toggle');
    expect(toggles).toHaveLength(2);
    expect(toggles[0].textContent).toBe('Keep');

    // Skip second hunk so only the first hunk is applied
    toggles[1].dispatchEvent({ type: 'click' });
    expect(toggles[1].textContent).toBe('Skipped');

    const acceptBtn = (modal as any).acceptBtn;
    expect(acceptBtn.textContent).toBe('Accept 1/2 hunks (Mod+Enter)');

    modal.acceptAndApply();
    expect(mockEditor.replaceRange).toHaveBeenCalledWith(
      'ALPHA\nmid\nomega',
      { line: 0, ch: 0 },
      { line: 2, ch: 5 },
    );
  });
});
