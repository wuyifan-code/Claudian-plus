/** @jest-environment jsdom */

import { ConstellationCubeWelcome } from '@/features/chat/ui/ConstellationCubeWelcome';

function attachObsidianDomHelpers<T extends HTMLElement>(el: T): T {
  const target = el as T & {
    createDiv: (opts?: { cls?: string }) => HTMLDivElement;
    createEl: <K extends keyof HTMLElementTagNameMap>(tag: K, opts?: { cls?: string }) => HTMLElementTagNameMap[K];
  };
  target.createDiv = (opts?: { cls?: string }) => {
    const child = document.createElement('div');
    if (opts?.cls) child.className = opts.cls;
    el.appendChild(child);
    return attachObsidianDomHelpers(child);
  };
  target.createEl = <K extends keyof HTMLElementTagNameMap>(tag: K, opts?: { cls?: string }) => {
    const child = document.createElement(tag);
    if (opts?.cls) child.className = opts.cls;
    el.appendChild(child);
    return attachObsidianDomHelpers(child);
  };
  return target;
}

describe('ConstellationCubeWelcome lifecycle', () => {
  let resizeCallbacks: Array<() => void> = [];
  let hiddenValue = false;
  let originalHiddenDescriptor: PropertyDescriptor | undefined;
  let rafId = 0;
  let mockCtx: Record<string, unknown>;

  beforeEach(() => {
    jest.clearAllMocks();
    resizeCallbacks = [];
    hiddenValue = false;
    rafId = 0;

    originalHiddenDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'hidden')
      ?? Object.getOwnPropertyDescriptor(document, 'hidden');
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hiddenValue,
    });

    (globalThis as Record<string, unknown>).ResizeObserver = class {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe(): void {}
      disconnect(): void {}
    };

    mockCtx = {
      clearRect: jest.fn(),
      setTransform: jest.fn(),
      createRadialGradient: () => ({ addColorStop: jest.fn() }),
      fillRect: jest.fn(),
      drawImage: jest.fn(),
      beginPath: jest.fn(),
      moveTo: jest.fn(),
      lineTo: jest.fn(),
      stroke: jest.fn(),
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      globalAlpha: 1,
      globalCompositeOperation: 'source-over',
    };

    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      mockCtx as unknown as CanvasRenderingContext2D,
    );
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => ++rafId);
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (originalHiddenDescriptor) {
      Object.defineProperty(document, 'hidden', originalHiddenDescriptor);
    } else {
      delete (document as unknown as Record<string, unknown>).hidden;
    }
  });

  function setWrapperSize(wrapperEl: HTMLElement, width: number, height: number): void {
    Object.defineProperty(wrapperEl, 'clientWidth', { configurable: true, get: () => width });
    Object.defineProperty(wrapperEl, 'clientHeight', { configurable: true, get: () => height });
  }

  function createParentWithSizedWrapper(width: number, height: number): {
    parentEl: HTMLElement;
    getWrapper: () => HTMLElement;
  } {
    const parentEl = attachObsidianDomHelpers(document.createElement('div')) as HTMLElement & {
      createDiv: (opts?: { cls?: string }) => HTMLDivElement;
    };
    const createDivOriginal = parentEl.createDiv.bind(parentEl);
    let wrapperEl: HTMLElement | null = null;
    parentEl.createDiv = (opts?: { cls?: string }) => {
      const el = createDivOriginal(opts);
      setWrapperSize(el, width, height);
      wrapperEl = el;
      return el;
    };
    return {
      parentEl,
      getWrapper: () => wrapperEl!,
    };
  }

  it('does not start rendering while container is zero-sized, then starts once laid out', () => {
    const { parentEl, getWrapper } = createParentWithSizedWrapper(0, 0);

    const cube = new ConstellationCubeWelcome(parentEl);
    expect(mockCtx.clearRect).not.toHaveBeenCalled();
    expect(window.requestAnimationFrame).not.toHaveBeenCalled();

    setWrapperSize(getWrapper(), 240, 240);
    resizeCallbacks.forEach((cb) => cb());

    expect(mockCtx.setTransform).toHaveBeenCalled();
    expect(mockCtx.clearRect).toHaveBeenCalledTimes(1);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    cube.destroy();
  });

  it('pauses on document hidden and zero resize without overriding explicit pause()', () => {
    const { parentEl, getWrapper } = createParentWithSizedWrapper(220, 220);

    const cube = new ConstellationCubeWelcome(parentEl);
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(1);

    // Document becomes hidden -> stops animation frame
    hiddenValue = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.cancelAnimationFrame).toHaveBeenCalled();

    // Document becomes visible again -> resumes
    hiddenValue = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);

    // Collapse to zero width -> stops animation frame
    setWrapperSize(getWrapper(), 0, 220);
    resizeCallbacks.forEach((cb) => cb());
    expect(window.cancelAnimationFrame).toHaveBeenCalledTimes(2);

    // Explicit pause while collapsed, then expand -> must NOT auto-resume
    cube.pause();
    setWrapperSize(getWrapper(), 220, 220);
    resizeCallbacks.forEach((cb) => cb());
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(2);

    // Explicit resume -> resumes animation
    cube.resume();
    expect(window.requestAnimationFrame).toHaveBeenCalledTimes(3);

    cube.destroy();
  });
});
