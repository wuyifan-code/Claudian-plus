/**
 * @jest-environment jsdom
 */
import type { UiRenderHost } from '@/features/chat/rendering/ui/widgets/context';
import {
  pruneDetachedUiBlocks,
  renderUiBlock,
} from '@/features/chat/rendering/UiBlockRenderer';

import { flushFrame, installManualFrames } from './frame';

let blockCounter = 0;
let frames: ReturnType<typeof installManualFrames>;

function renderProgram(
  source: string,
  options: {
    host?: UiRenderHost;
    onCopy?: (text: string) => void;
  } = {},
): HTMLElement {
  blockCounter += 1;
  const container = document.createElement('div');
  document.body.appendChild(container);
  renderUiBlock(container, source, {
    blockKey: `quote:${blockCounter}`,
    host: options.host,
    callbacks: options.onCopy ? { onCopy: options.onCopy } : undefined,
  });
  return container;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('Quote vault verification', () => {
  beforeEach(() => {
    frames = installManualFrames();
  });

  afterEach(() => {
    frames.restore();
    document.body.replaceChildren();
    pruneDetachedUiBlocks();
  });

  it('keeps static citations unchanged when verifyQuote returns null or is absent', async () => {
    const withoutHost = renderProgram('root = Quote("Measure twice.", "Craftsperson")');
    expect(withoutHost.querySelector('.claudian-plus-ui-quote')?.textContent).toContain('Measure twice.');
    expect(withoutHost.querySelector('cite')?.textContent).toBe('Craftsperson');
    expect(withoutHost.querySelector('.claudian-plus-ui-quote-source')).toBeNull();

    const nonVaultCite = renderProgram('root = Quote("External text", "https://example.com")', {
      host: { verifyQuote: async () => null },
    });
    await flushMicrotasks();
    expect(nonVaultCite.querySelector('.claudian-plus-ui-quote')?.classList.contains('is-verified')).toBe(false);
    expect(nonVaultCite.querySelector('.claudian-plus-ui-quote')?.classList.contains('is-mismatch')).toBe(false);
    expect(nonVaultCite.querySelector('.claudian-plus-ui-quote-source')).toBeNull();
  });

  it('marks verified vault quotes with their line span and jumps to the line on click', async () => {
    const openNote = jest.fn();
    const container = renderProgram('root = Quote("Exact quote across\\ntwo lines.", "Notes/Source")', {
      host: {
        openNote,
        verifyQuote: async () => ({
          status: 'verified',
          path: 'Notes/Source.md',
          linktext: 'Notes/Source',
          firstLine: 12,
          lastLine: 13,
        }),
      },
    });

    await flushMicrotasks();

    const quote = container.querySelector('.claudian-plus-ui-quote');
    const sourceBtn = container.querySelector<HTMLButtonElement>('.claudian-plus-ui-quote-source');
    expect(quote?.classList.contains('is-verified')).toBe(true);
    expect(sourceBtn?.textContent).toContain('Notes/Source · L12–13');

    sourceBtn!.click();
    expect(openNote).toHaveBeenCalledWith('Notes/Source.md', 12);
  });

  it('shows a single line label for single-line matches and flags mismatches without losing navigation', async () => {
    const openNote = jest.fn();
    const verified = renderProgram('root = Quote("Single line", "Notes/One")', {
      host: {
        openNote,
        verifyQuote: async () => ({
          status: 'verified',
          path: 'Notes/One.md',
          linktext: 'Notes/One',
          firstLine: 4,
          lastLine: 4,
        }),
      },
    });
    await flushMicrotasks();
    expect(verified.querySelector('.claudian-plus-ui-quote-source')?.textContent).toContain('Notes/One · L4');

    const mismatch = renderProgram('root = Quote("Altered wording", "Notes/One")', {
      host: {
        openNote,
        verifyQuote: async () => ({
          status: 'mismatch',
          path: 'Notes/One.md',
          linktext: 'Notes/One',
        }),
      },
    });
    await flushMicrotasks();
    expect(mismatch.querySelector('.claudian-plus-ui-quote')?.classList.contains('is-mismatch')).toBe(true);
    const btn = mismatch.querySelector<HTMLButtonElement>('.claudian-plus-ui-quote-source');
    expect(btn?.textContent).toContain('Not found verbatim');
    btn!.click();
    expect(openNote).toHaveBeenCalledWith('Notes/One.md', undefined);
  });

  it('ignores late verification results after the quote leaves the DOM', async () => {
    let resolveVerify: ((value: null) => void) | undefined;
    const container = renderProgram('root = Quote("Hello", "Notes/One")', {
      host: {
        verifyQuote: () => new Promise((resolve) => {
          resolveVerify = () => resolve(null);
        }),
      },
    });
    container.remove();
    resolveVerify?.(null);
    await flushMicrotasks();
    expect(container.querySelector('.claudian-plus-ui-quote-source')).toBeNull();
  });

  it('copies only selected checklist items through @Pick and @Join', () => {
    const onCopy = jest.fn();
    const container = renderProgram([
      'root = Col([list, exportBtn])',
      'items = ["Keep point A", "Drop point B", "Keep point C"]',
      '$picked = []',
      'list = Checklist(items, $picked)',
      'exportBtn = Button("Copy selected", @Copy(@Join(@Pick(items, $picked), "\\n")))',
    ].join('\n'), { onCopy });

    container.querySelectorAll<HTMLButtonElement>('.claudian-plus-ui-checklist-item')[0]!.click();
    flushFrame();
    container.querySelectorAll<HTMLButtonElement>('.claudian-plus-ui-checklist-item')[2]!.click();
    flushFrame();

    container.querySelector<HTMLButtonElement>('.claudian-plus-ui-button')!.click();
    expect(onCopy).toHaveBeenCalledWith('Keep point A\nKeep point C');
  });
});
