import {
  CornerDots,
  type DotStateInput,
  renderStaticCornerDots,
} from '@/shared/cornerDots/CornerDots';

import { getActiveDocument } from '../../../utils/obsidianCompat';
import { collapseElement, setupCollapsible } from './collapsible';

export type RenderContentFn = (el: HTMLElement, markdown: string) => Promise<void>;

const THINKING_DOTS_SIZE = 18;
const FINALIZE_SETTLE_DELAY_MS = 600;

function hasSvgDocument(host: HTMLElement): boolean {
  const doc = (host as { ownerDocument?: Document | null }).ownerDocument ?? getActiveDocument();
  return Boolean(doc && typeof doc.createElementNS === 'function');
}

export interface ThinkingBlockState {
  wrapperEl: HTMLElement;
  contentEl: HTMLElement;
  labelEl: HTMLElement;
  content: string;
  startTime: number;
  timerInterval: number | null;
  timerWindow: Window | null;
  isExpanded: boolean;
  dotsController?: CornerDots | null;
  dotsHost?: HTMLElement | null;
  dotsFinalizeTimer?: number | null;
}

export function createThinkingBlock(
  parentEl: HTMLElement,
  renderContent: RenderContentFn
): ThinkingBlockState {
  const wrapperEl = parentEl.createDiv({ cls: 'claudian-plus-thinking-block' });

  // Header (clickable to expand/collapse)
  const header = wrapperEl.createDiv({ cls: 'claudian-plus-thinking-header' });
  header.setAttribute('tabindex', '0');
  header.setAttribute('role', 'button');
  header.setAttribute('aria-expanded', 'false');
  header.setAttribute('aria-label', 'Execution details - click to expand');

  // CornerDots animation (thinking gyroscope ring)
  const dotsHost = header.createDiv({
    cls: 'claudian-plus-thinking-dots claudian-plus-thinking-dots--active',
    attr: { 'aria-hidden': 'true' },
  });
  const dotsController = hasSvgDocument(dotsHost)
    ? new CornerDots(dotsHost, { state: 'think', size: THINKING_DOTS_SIZE })
    : null;

  // Label with timer
  const labelEl = header.createSpan({ cls: 'claudian-plus-thinking-label' });
  const startTime = Date.now();
  labelEl.setText('Working 0s...');

  // Start timer interval to update label every second
  const timerWindow = wrapperEl.ownerDocument.defaultView ?? window;
  const timerInterval = timerWindow.setInterval(() => {
    const elapsed = Math.floor((Date.now() - startTime) / 1000);
    labelEl.setText(`Working ${elapsed}s...`);
  }, 1000);

  // Collapsible content (collapsed by default)
  const contentEl = wrapperEl.createDiv({ cls: 'claudian-plus-thinking-content' });

  // Create state object first so toggle can reference it
  const state: ThinkingBlockState = {
    wrapperEl,
    contentEl,
    labelEl,
    content: '',
    startTime,
    timerInterval,
    timerWindow,
    isExpanded: false,
    dotsController,
    dotsHost,
  };

  // Setup collapsible behavior (handles click, keyboard, ARIA, CSS)
  setupCollapsible(wrapperEl, header, contentEl, state);

  return state;
}

export function updateThinkingBlockDotState(
  state: ThinkingBlockState | null | undefined,
  nextState: DotStateInput,
  immediate = false
): void {
  state?.dotsController?.setState(nextState, immediate);
}

export async function appendThinkingContent(
  state: ThinkingBlockState,
  content: string,
  renderContent: RenderContentFn
) {
  state.content += content;
  await renderContent(state.contentEl, state.content);
}

export function finalizeThinkingBlock(state: ThinkingBlockState): number {
  // Stop the timer
  if (state.timerInterval !== null) {
    (state.timerWindow ?? window).clearInterval(state.timerInterval);
    state.timerInterval = null;
  }

  // Smoothly collapse into the hub and bloom into default, then freeze to zero-rAF SVG.
  const finalizeWin = state.timerWindow ?? (state.wrapperEl?.ownerDocument?.defaultView ?? window);
  state.timerWindow = null;
  if (state.dotsController) {
    state.dotsController.setState('default', true);
    if (state.dotsFinalizeTimer != null) {
      finalizeWin.clearTimeout(state.dotsFinalizeTimer);
    }
    state.dotsFinalizeTimer = finalizeWin.setTimeout(() => {
      state.dotsFinalizeTimer = null;
      state.dotsController?.destroy();
      state.dotsController = null;
      if (state.dotsHost && state.dotsHost.isConnected !== false) {
        state.dotsHost.removeClass('claudian-plus-thinking-dots--active');
        if (hasSvgDocument(state.dotsHost)) {
          renderStaticCornerDots(state.dotsHost, { state: 'default', size: THINKING_DOTS_SIZE });
        }
      }
    }, FINALIZE_SETTLE_DELAY_MS);
  } else {
    state.dotsHost?.removeClass('claudian-plus-thinking-dots--active');
  }

  // Calculate final duration
  const durationSeconds = Math.floor((Date.now() - state.startTime) / 1000);

  // Update label to show final duration (without "...")
  state.labelEl.setText(`Execution details · ${durationSeconds}s`);

  // Collapse when done and sync state
  const header = state.wrapperEl.querySelector('.claudian-plus-thinking-header');
  if (header) {
    collapseElement(state.wrapperEl, header as HTMLElement, state.contentEl, state);
  }

  return durationSeconds;
}

export function cleanupThinkingBlock(state: ThinkingBlockState | null) {
  const win = state?.timerWindow ?? state?.wrapperEl?.ownerDocument?.defaultView ?? window;
  if (state?.timerInterval !== null && state?.timerInterval !== undefined) {
    win.clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  if (state?.dotsFinalizeTimer !== null && state?.dotsFinalizeTimer !== undefined) {
    win.clearTimeout(state.dotsFinalizeTimer);
    state.dotsFinalizeTimer = null;
  }
  if (state) state.timerWindow = null;
  state?.dotsController?.destroy();
  if (state?.dotsHost) {
    state.dotsHost.remove();
    state.dotsHost = null;
  }
  if (state) state.dotsController = null;
}

export interface ThinkingSummaryOptions {
  durationMs?: number;
  durationSeconds?: number;
}

export function buildThinkingSummary(opts: ThinkingSummaryOptions): string {
  if (typeof opts.durationMs === 'number') {
    const s = (opts.durationMs / 1000).toFixed(opts.durationMs % 1000 === 0 ? 0 : 1);
    return `Thought · ${s}s`;
  }
  if (typeof opts.durationSeconds === 'number') {
    return `Thought · ${opts.durationSeconds}s`;
  }
  return 'Thought';
}

export interface StoredThinkingOptions {
  collapsedByDefault?: boolean;
}

export function renderStoredThinkingBlock(
  parentEl: HTMLElement,
  content: string,
  durationSeconds: number | undefined,
  renderContent: RenderContentFn,
  options: StoredThinkingOptions = {}
): HTMLElement {
  const wrapperEl = parentEl.createDiv({ cls: 'claudian-plus-thinking-block' });

  // Header (clickable to expand/collapse)
  const header = wrapperEl.createDiv({ cls: 'claudian-plus-thinking-header' });
  header.setAttribute('tabindex', '0');
  header.setAttribute('role', 'button');
  header.setAttribute('aria-expanded', 'false');
  header.setAttribute('aria-label', 'Execution details - click to expand');

  // Static CornerDots icon for stored block (zero rAF / observer overhead)
  const dotsHost = header.createDiv({
    cls: 'claudian-plus-thinking-dots',
    attr: { 'aria-hidden': 'true' },
  });
  if (hasSvgDocument(dotsHost)) {
    renderStaticCornerDots(dotsHost, { state: 'default', size: THINKING_DOTS_SIZE });
  }

  // Label with duration
  const labelEl = header.createSpan({ cls: 'claudian-plus-thinking-label' });
  const labelText = durationSeconds !== undefined
    ? `Execution details · ${durationSeconds}s`
    : 'Execution details';
  labelEl.setText(labelText);

  // Collapsible content
  const contentEl = wrapperEl.createDiv({ cls: 'claudian-plus-thinking-content' });
  void renderContent(contentEl, content).catch(() => {
    contentEl.setText(content);
  });

  // Setup collapsible behavior (handles click, keyboard, ARIA, CSS)
  const state = { isExpanded: false };
  setupCollapsible(wrapperEl, header, contentEl, state, {
    initiallyExpanded: options.collapsedByDefault ? false : false,
  });

  return wrapperEl;
}
