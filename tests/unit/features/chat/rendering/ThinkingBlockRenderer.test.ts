import {
  cleanupThinkingBlock,
  finalizeThinkingBlock,
  type ThinkingBlockState,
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

describe('ThinkingBlockRenderer timer cleanup', () => {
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

  it('destroys the animated blob engine after the celebrate beat on finalize', () => {
    jest.useFakeTimers();
    try {
      const destroy = jest.fn();
      const setState = jest.fn();
      const timerWin = {
        clearInterval: jest.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      } as unknown as Window;
      const state = createThinkingState(1);
      state.timerWindow = timerWin;
      state.blobEngine = { destroy, setState } as unknown as ThinkingBlockState['blobEngine'];

      finalizeThinkingBlock(state);
      expect(setState).toHaveBeenCalledWith('celebrate');
      expect(destroy).not.toHaveBeenCalled();

      jest.advanceTimersByTime(1200);
      expect(destroy).toHaveBeenCalledTimes(1);
      expect(state.blobEngine).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});
