/**
 * @jest-environment jsdom
 */
import type { App, MarkdownPostProcessorContext } from 'obsidian';

import {
  type NoteUiEmbedDeps,
  type NoteUiEmbedHandle,
  type NoteUiEmbedHandler,
  registerNoteUiEmbed,
} from '@/features/chat/rendering/NoteUiEmbed';
import { MAX_UI_EMBED_CHARS } from '@/features/chat/rendering/ui/noteFence';
import { UI_STATE_FLUSH_DEBOUNCE_MS } from '@/features/chat/rendering/ui/uiStatePersistence';
import {
  pruneDetachedUiBlocks,
  uiBlockSubscriptionCount,
} from '@/features/chat/rendering/UiBlockRenderer';

const PROGRAM = [
  'root = Col([heading, body])',
  'heading = Title("Embedded")',
  'body = Text("Hello note")',
].join('\n');

const BUDGET = [
  'root = Col([Slider($people, 1, 20, 1, "People"), Stat("Total", $people * 120), Button("Reset", @Reset($people))])',
  '$people = 3',
].join('\n');

function createApp(storage = new Map<string, string>()) {
  return {
    loadLocalStorage: jest.fn((key: string): unknown => JSON.parse(storage.get(key) ?? 'null')),
    saveLocalStorage: jest.fn((key: string, value: unknown) => {
      storage.set(key, JSON.stringify(value));
    }),
    metadataCache: {
      getFirstLinkpathDest: jest.fn(() => null),
      getFileCache: jest.fn(() => null),
    },
    vault: {
      cachedRead: jest.fn(async () => ''),
      adapter: { getResourcePath: jest.fn((path: string) => 'app://' + path) },
    },
    workspace: {
      openLinkText: jest.fn(),
      getLeavesOfType: jest.fn(() => []),
    },
  };
}

interface Harness {
  handlers: Map<string, NoteUiEmbedHandler>;
  handle: NoteUiEmbedHandle;
  app: ReturnType<typeof createApp>;
}

function createCtx(sourcePath = 'Notes/embed.md', lineStart?: number) {
  const added: Array<{ unload(): void }> = [];
  const ctx = {
    sourcePath,
    docId: 'doc-1',
    frontmatter: null,
    addChild: jest.fn((child: { unload(): void }) => {
      added.push(child);
      return child;
    }),
    getSectionInfo: jest.fn(() => lineStart === undefined
      ? null
      : { lineStart, lineEnd: lineStart + 3, text: '' }),
  };
  return { ctx: ctx as unknown as MarkdownPostProcessorContext, added };
}

function install(overrides: Partial<NoteUiEmbedDeps> = {}, storage?: Map<string, string>): Harness {
  const app = createApp(storage);
  const handlers = new Map<string, NoteUiEmbedHandler>();
  const handle = registerNoteUiEmbed({
    app: app as unknown as App,
    registerCodeBlockProcessor: (language, handler) => {
      handlers.set(language, handler);
    },
    ...overrides,
  });
  return { handlers, handle, app };
}

function mount(
  harness: Harness,
  source: string,
  ctx: MarkdownPostProcessorContext,
): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  harness.handlers.get('claudian-ui')!(source, el, ctx);
  return el;
}

function getSlider(el: HTMLElement): HTMLInputElement {
  return el.querySelector<HTMLInputElement>('input[type=range]')!;
}

function setPeople(el: HTMLElement, value: string): void {
  const slider = getSlider(el);
  slider.value = value;
  slider.dispatchEvent(new Event('change', { bubbles: true }));
}

describe('registerNoteUiEmbed', () => {
  afterEach(() => {
    document.body.replaceChildren();
    pruneDetachedUiBlocks();
  });

  it('registers both interface fence languages', () => {
    const harness = install();
    expect([...harness.handlers.keys()]).toEqual(['claudian-ui', 'openui']);
    harness.handle.dispose();
  });

  it('renders a fence as native DOM inside the note token scope', () => {
    const harness = install();
    const el = mount(harness, PROGRAM, createCtx().ctx);

    expect(el.querySelector('.claudian-plus-ui-embed')).not.toBeNull();
    expect(el.querySelector('.claudian-plus-ui-embed .claudian-plus-ui-block')).not.toBeNull();
    expect(el.textContent).toContain('Embedded');
    expect(el.textContent).toContain('Hello note');
    harness.handle.dispose();
  });

  it('falls back to plain source when the program cannot be rendered', () => {
    const harness = install();
    const el = mount(harness, 'this is not a program', createCtx().ctx);

    expect(el.querySelector('.claudian-plus-ui-embed')).toBeNull();
    expect(el.querySelector('pre code')?.textContent).toContain('this is not a program');
    harness.handle.dispose();
  });

  it('falls back for programs above the size guard', () => {
    const harness = install();
    const source = 'root = Text("' + 'x'.repeat(MAX_UI_EMBED_CHARS) + '")';
    const el = mount(harness, source, createCtx().ctx);

    expect(el.querySelector('pre code')).not.toBeNull();
    harness.handle.dispose();
  });

  it('keeps identical fences in one note on separate state scopes', () => {
    const harness = install();
    const first = mount(harness, PROGRAM, createCtx().ctx);
    const second = mount(harness, PROGRAM, createCtx().ctx);

    expect(uiBlockSubscriptionCount()).toBe(2);
    // A shared key would have released the first block when the second mounted.
    expect(first.querySelectorAll('.claudian-plus-ui-toolbar')).toHaveLength(1);
    expect(second.querySelectorAll('.claudian-plus-ui-toolbar')).toHaveLength(1);
    harness.handle.dispose();
    expect(uiBlockSubscriptionCount()).toBe(0);
  });

  it('restores committed state after a fresh registration and persists reset', () => {
    const storage = new Map<string, string>();
    const first = install({}, storage);
    const el = mount(first, BUDGET, createCtx('Notes/embed.md', 2).ctx);
    setPeople(el, '7');
    first.handle.dispose();

    const restarted = install({}, storage);
    const restored = mount(restarted, BUDGET, createCtx('Notes/embed.md', 2).ctx);
    expect(restored.textContent).toContain('840');
    expect(getSlider(restored).value).toBe('7');
    restored.querySelector<HTMLButtonElement>('.claudian-plus-ui-button')!.click();
    restarted.handle.dispose();

    const reset = install({}, storage);
    expect(getSlider(mount(reset, BUDGET, createCtx('Notes/embed.md', 2).ctx)).value).toBe('3');
    reset.handle.dispose();
  });

  it('restores duplicate fences by note and position even when mounted in a different order', () => {
    const storage = new Map<string, string>();
    const first = install({}, storage);
    setPeople(mount(first, BUDGET, createCtx('Notes/embed.md', 2).ctx), '6');
    setPeople(mount(first, BUDGET, createCtx('Notes/embed.md', 25).ctx), '11');
    first.handle.dispose();

    const restarted = install({}, storage);
    expect(getSlider(mount(restarted, BUDGET, createCtx('Notes/embed.md', 25).ctx)).value).toBe('11');
    expect(getSlider(mount(restarted, BUDGET, createCtx('Notes/embed.md', 2).ctx)).value).toBe('6');
    expect(getSlider(mount(restarted, BUDGET, createCtx('Notes/other.md', 2).ctx)).value).toBe('3');
    const changedProgram = BUDGET.replace('$people = 3', '$people = 4');
    expect(getSlider(mount(restarted, changedProgram, createCtx('Notes/embed.md', 2).ctx)).value).toBe('4');
    restarted.handle.dispose();
  });

  it('keeps changes from both panes of the same note after restart', () => {
    const program = [
      'root = Col([Slider($people, 1, 20), Slider($chairs, 1, 20)])',
      '$people = 3',
      '$chairs = 3',
    ].join('\n');
    const storage = new Map<string, string>();
    const first = install({}, storage);
    const left = mount(first, program, createCtx('Notes/embed.md', 2).ctx);
    const right = mount(first, program, createCtx('Notes/embed.md', 2).ctx);
    setPeople(left, '7');
    const chairs = right.querySelectorAll<HTMLInputElement>('input[type=range]')[1]!;
    chairs.value = '9';
    chairs.dispatchEvent(new Event('change', { bubbles: true }));
    first.handle.dispose();

    const restarted = install({}, storage);
    const restored = mount(restarted, program, createCtx('Notes/embed.md', 2).ctx);
    const values = Array.from(restored.querySelectorAll<HTMLInputElement>('input[type=range]'))
      .map((slider) => slider.value);
    expect(values).toEqual(['7', '9']);
    restarted.handle.dispose();
  });

  it('debounces rapid text edits into a single localStorage write', () => {
    jest.useFakeTimers();
    try {
      const program = [
        'root = Col([Input($name, "Name")])',
        '$name = ""',
      ].join('\n');
      const storage = new Map<string, string>();
      const harness = install({}, storage);
      const el = mount(harness, program, createCtx('Notes/embed.md', 2).ctx);
      const input = el.querySelector<HTMLInputElement>('input')!;

      for (const value of ['a', 'ab', 'abc']) {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }

      expect(harness.app.saveLocalStorage).not.toHaveBeenCalled();

      jest.advanceTimersByTime(UI_STATE_FLUSH_DEBOUNCE_MS - 1);
      expect(harness.app.saveLocalStorage).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1);
      expect(harness.app.saveLocalStorage).toHaveBeenCalledTimes(1);

      harness.handle.dispose();

      const restarted = install({}, storage);
      const restored = mount(restarted, program, createCtx('Notes/embed.md', 2).ctx);
      expect(restored.querySelector<HTMLInputElement>('input')!.value).toBe('abc');
      restarted.handle.dispose();
    } finally {
      jest.useRealTimers();
    }
  });

  it('flushes pending debounced edits when the last note section unloads', () => {
    jest.useFakeTimers();
    try {
      const storage = new Map<string, string>();
      const first = install({}, storage);
      const { ctx, added } = createCtx('Notes/embed.md', 2);
      const el = mount(first, BUDGET, ctx);
      setPeople(el, '8');

      expect(first.app.saveLocalStorage).not.toHaveBeenCalled();
      added[0]!.unload();
      expect(first.app.saveLocalStorage).toHaveBeenCalledTimes(1);
      first.handle.dispose();

      const restarted = install({}, storage);
      expect(getSlider(mount(restarted, BUDGET, createCtx('Notes/embed.md', 2).ctx)).value).toBe('8');
      restarted.handle.dispose();
    } finally {
      jest.useRealTimers();
    }
  });

  it('bridges @ToAssistant to the chat composer', () => {
    const prefillChat = jest.fn();
    const harness = install({ prefillChat });
    const el = mount(harness, 'root = Button("Ask", @ToAssistant("explain"))', createCtx().ctx);

    (el.querySelector('.claudian-plus-ui-button') as HTMLElement).click();

    expect(prefillChat).toHaveBeenCalledWith('explain');
    harness.handle.dispose();
  });

  it('releases the block when Obsidian removes the section', () => {
    const harness = install();
    const { ctx, added } = createCtx();
    mount(harness, PROGRAM, ctx);

    expect(uiBlockSubscriptionCount()).toBe(1);
    added[0]!.unload();
    expect(uiBlockSubscriptionCount()).toBe(0);
    harness.handle.dispose();
  });

  it('disposes every mounted block on unload', () => {
    const harness = install();
    mount(harness, PROGRAM, createCtx().ctx);
    expect(uiBlockSubscriptionCount()).toBe(1);

    harness.handle.dispose();

    expect(uiBlockSubscriptionCount()).toBe(0);
  });
});

describe('registerNoteUiEmbed deferred build', () => {
  const idleCallbacks: Array<() => void> = [];
  const cancelIdle = jest.fn();

  beforeEach(() => {
    idleCallbacks.length = 0;
    cancelIdle.mockClear();
    (window as unknown as {
      requestIdleCallback: (callback: () => void) => number;
      cancelIdleCallback: (handle: number) => void;
    }).requestIdleCallback = (callback: () => void) => {
      idleCallbacks.push(callback);
      return idleCallbacks.length;
    };
    (window as unknown as { cancelIdleCallback: (handle: number) => void }).cancelIdleCallback = cancelIdle;
  });

  afterEach(() => {
    document.body.replaceChildren();
    pruneDetachedUiBlocks();
    delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback;
    delete (window as unknown as { cancelIdleCallback?: unknown }).cancelIdleCallback;
  });

  it('reserves space first and builds when idle', () => {
    const harness = install();
    const el = mount(harness, PROGRAM, createCtx().ctx);
    const wrapper = el.querySelector('.claudian-plus-ui-embed') as HTMLElement;

    expect(idleCallbacks).toHaveLength(1);
    expect(wrapper.classList.contains('is-pending')).toBe(true);
    expect(wrapper.style.getPropertyValue('--claudian-plus-ui-embed-reserve')).toMatch(/^\d+px$/);
    // Nothing is built yet: the note paints without the widget tree.
    expect(el.textContent).not.toContain('Hello note');

    idleCallbacks[0]!();

    expect(el.textContent).toContain('Hello note');
    expect(wrapper.classList.contains('is-pending')).toBe(false);
    harness.handle.dispose();
  });

  it('cancels a pending build when the section unloads', () => {
    const harness = install();
    const { ctx, added } = createCtx();
    const el = mount(harness, PROGRAM, ctx);

    added[0]!.unload();
    expect(cancelIdle).toHaveBeenCalled();

    // A stale callback must not build into a released block.
    idleCallbacks[0]!();
    expect(el.textContent).not.toContain('Hello note');
    expect(uiBlockSubscriptionCount()).toBe(0);
    harness.handle.dispose();
  });

  it('builds immediately when the environment cannot defer', () => {
    delete (window as unknown as { requestIdleCallback?: unknown }).requestIdleCallback;
    const harness = install();
    const el = mount(harness, PROGRAM, createCtx().ctx);

    expect(el.textContent).toContain('Hello note');
    expect(el.querySelector('.claudian-plus-ui-embed')!.classList.contains('is-pending')).toBe(false);
    harness.handle.dispose();
  });
});
