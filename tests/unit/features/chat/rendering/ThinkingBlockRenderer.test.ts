import { createMockEl } from '@test/helpers/mockElement';

import {
  cleanupThinkingBlock,
  createThinkingBlock,
  finalizeThinkingBlock,
  renderStoredThinkingBlock,
  type ThinkingBlockState,
  updateThinkingBlockDotState,
} from '@/features/chat/rendering/ThinkingBlockRenderer';

jest.mock('@/features/chat/rendering/collapsible', () => ({
  collapseElement: jest.fn(),
  setupCollapsible: jest.fn(),
}));

function createThinkingState(timerInterval: number | null): ThinkingBlockState {
  return {
    wrapperEl: { querySelector: jest.fn().mockReturnValue(null) } as unknown as HTMLElement,
    contentEl: {} as HTMLElement,
    labelEl: { setText: jest.fn() } as unknown as HTMLElement,
    content: '',
    startTime: Date.now(),
    timerInterval,
    timerWindow: { clearInterval: jest.fn() } as unknown as Window,
    isExpanded: false,
  };
}

describe('ThinkingBlockRenderer', () => {
  it('mounts CornerDots in think state when creating a live thinking block', () => {
    jest.useFakeTimers();
    try {
      const parentEl = createMockEl();
      const state = createThinkingBlock(parentEl as unknown as HTMLElement, jest.fn());

      expect(state.dotsHost).toBeDefined();
      expect(state.dotsHost?.hasClass('claudian-plus-thinking-dots')).toBe(true);
      expect(state.dotsHost?.hasClass('claudian-plus-thinking-dots--active')).toBe(true);
      expect(state.dotsController).not.toBeNull();
      expect(state.dotsController?.getState()).toBe('think');
      expect(parentEl.querySelector('.claudian-plus-thinking-blob')).toBeNull();

      updateThinkingBlockDotState(state, 'search', true);
      expect(state.dotsController?.getTransitionPhase()).toBe('out');

      cleanupThinkingBlock(state);
    } finally {
      jest.useRealTimers();
    }
  });

  it('finalizes a timer whose browser handle is zero', () => {
    const state = createThinkingState(0);
    const timerWindow = state.timerWindow as unknown as { clearInterval: jest.Mock };

    finalizeThinkingBlock(state);

    expect(timerWindow.clearInterval).toHaveBeenCalledWith(0);
    expect(state.timerWindow).toBeNull();
    expect(state.timerInterval).toBeNull();
  });

  it('cleans up a zero-valued timer when a thinking block is discarded', () => {
    const state = createThinkingState(0);
    const timerWindow = state.timerWindow as unknown as { clearInterval: jest.Mock };

    cleanupThinkingBlock(state);

    expect(timerWindow.clearInterval).toHaveBeenCalledWith(0);
    expect(state.timerWindow).toBeNull();
    expect(state.timerInterval).toBeNull();
  });

  it('destroys the animated CornerDots controller and settles into static default on finalize', () => {
    jest.useFakeTimers();
    try {
      const destroy = jest.fn();
      const setState = jest.fn();
      const timerWin = {
        clearInterval: jest.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      } as unknown as Window;
      const dotsHost = createMockEl();
      dotsHost.addClass('claudian-plus-thinking-dots--active');
      const state = createThinkingState(1);
      state.timerWindow = timerWin;
      state.dotsHost = dotsHost as unknown as HTMLElement;
      state.dotsController = { destroy, setState } as unknown as ThinkingBlockState['dotsController'];

      finalizeThinkingBlock(state);
      expect(setState).toHaveBeenCalledWith('default', true);
      expect(destroy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(600);
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(state.dotsController).toBeNull();
      expect(dotsHost.hasClass('claudian-plus-thinking-dots--active')).toBe(false);
      expect(dotsHost.querySelector('svg')?.getAttribute('aria-label')).toBe('Loading: default');
    } finally {
      jest.useRealTimers();
    }
  });

  it('renders stored thinking blocks with a static CornerDots icon and zero rAF calls', () => {
    const parentEl = createMockEl();
    const rafSpy = jest.spyOn(parentEl.ownerDocument.defaultView, 'requestAnimationFrame');

    const wrapper = renderStoredThinkingBlock(
      parentEl as unknown as HTMLElement,
      'Stored reasoning',
      4,
      jest.fn().mockResolvedValue(undefined),
    );

    const dotsHost = (wrapper as unknown as ReturnType<typeof createMockEl>).querySelector(
      '.claudian-plus-thinking-dots',
    );
    expect(dotsHost).not.toBeNull();
    expect((wrapper as unknown as ReturnType<typeof createMockEl>).querySelector('.claudian-plus-thinking-blob')).toBeNull();
    expect(dotsHost?.querySelector('svg')?.getAttribute('aria-label')).toBe('Loading: default');
    expect(rafSpy).not.toHaveBeenCalled();
  });
});
