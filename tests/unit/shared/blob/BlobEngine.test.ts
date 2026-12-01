/**
 * @jest-environment jsdom
 */

import { createBlobEngine } from '@/shared/blob/BlobEngine';

describe('BlobEngine', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    global.IntersectionObserver = jest.fn(() => ({
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn(),
      takeRecords: jest.fn(),
      root: null,
      rootMargin: '',
      thresholds: [],
    })) as unknown as typeof IntersectionObserver;
    jest.useFakeTimers();
    global.requestAnimationFrame = jest.fn(() => 1) as unknown as typeof requestAnimationFrame;
    global.cancelAnimationFrame = jest.fn() as unknown as typeof cancelAnimationFrame;
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
    container.remove();
    delete (global as { IntersectionObserver?: unknown }).IntersectionObserver;
  });

  it('detaches pointer listeners on pause and reattaches on resume', () => {
    const addWinSpy = jest.spyOn(window, 'addEventListener');
    const removeWinSpy = jest.spyOn(window, 'removeEventListener');
    const addDocSpy = jest.spyOn(document, 'addEventListener');
    const removeDocSpy = jest.spyOn(document, 'removeEventListener');

    const engine = createBlobEngine(container, { followPointer: true });
    expect(addWinSpy).toHaveBeenCalledWith('pointermove', expect.any(Function), { passive: true });
    expect(addWinSpy).toHaveBeenCalledWith('pointerleave', expect.any(Function));
    expect(addDocSpy).toHaveBeenCalledWith('pointerleave', expect.any(Function));

    engine.pause();
    expect(removeWinSpy).toHaveBeenCalledWith('pointermove', expect.any(Function));
    expect(removeWinSpy).toHaveBeenCalledWith('pointerleave', expect.any(Function));
    expect(removeDocSpy).toHaveBeenCalledWith('pointerleave', expect.any(Function));

    addWinSpy.mockClear();
    engine.resume();
    expect(addWinSpy).toHaveBeenCalledWith('pointermove', expect.any(Function), { passive: true });

    engine.destroy();
  });
});
