/**
 * @jest-environment jsdom
 */

import {
  CornerDots,
  type DotState,
  evaluateHubTransition,
  evaluateState,
  HUB,
  normalizeState,
  renderStaticCornerDots,
  sampleOrbits,
  STATE_CONFIGS,
} from '@/shared/cornerDots/CornerDots';

const STATES: DotState[] = ['default', 'search', 'write', 'read', 'code', 'think'];
const FRAME = 1 / 120;

function visibleDots(dots: CornerDots): Array<{ cx: number; cy: number; rx: number }> {
  return Array.from(dots.svg.children)
    .filter((el) => Number(el.getAttribute('opacity')) > 0)
    .map((el) => ({
      cx: Number(el.getAttribute('cx')),
      cy: Number(el.getAttribute('cy')),
      rx: Number(el.getAttribute('rx')),
    }));
}

function stepUntil(dots: CornerDots, predicate: () => boolean, limit = 2000): void {
  for (let i = 0; i < limit; i++) {
    if (predicate()) return;
    dots.step(FRAME);
  }
  throw new Error('Condition was not reached within step limit');
}

describe('CornerDots', () => {
  let container: HTMLElement;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 1);
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
    container.remove();
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  });

  it('evaluates finite, continuous poses across loop wraps for all six states', () => {
    const eps = 1e-7;
    for (const state of STATES) {
      for (let i = 0; i <= 200; i++) {
        for (const pose of evaluateState(state, i / 200)) {
          expect(Object.values(pose).every(Number.isFinite)).toBe(true);
          expect(pose.rx).toBeGreaterThan(0);
          expect(pose.ry).toBeGreaterThan(0);
        }
      }

      for (let loop = 1; loop <= 6; loop++) {
        const before = evaluateState(state, loop - eps);
        const after = evaluateState(state, loop);
        expect(before).toHaveLength(STATE_CONFIGS[state].dots);
        expect(after).toHaveLength(before.length);
        before.forEach((dot, idx) => {
          expect(Math.abs(dot.cx - after[idx].cx)).toBeLessThan(1e-3);
          expect(Math.abs(dot.cy - after[idx].cy)).toBeLessThan(1e-3);
          expect(Math.abs(dot.rx - after[idx].rx)).toBeLessThan(1e-3);
          expect(Math.abs(dot.ry - after[idx].ry)).toBeLessThan(1e-3);
        });
      }
    }
  });

  it('computes exact hub transition boundaries and closed orbits', () => {
    for (const state of STATES) {
      const { dots, seams } = STATE_CONFIGS[state];
      const expectedHub = Array.from({ length: dots }, () => ({ ...HUB }));
      for (const seam of seams) {
        expect(evaluateHubTransition(state, 'out', 0, seam)).toEqual(evaluateState(state, seam));
        expect(evaluateHubTransition(state, 'out', 1, seam)).toEqual(expectedHub);
      }
      expect(evaluateHubTransition(state, 'in', 0)).toEqual(expectedHub);
      expect(evaluateHubTransition(state, 'in', 1)).toEqual(evaluateState(state, 0));

      const orbits = sampleOrbits(state, 20);
      expect(orbits).toHaveLength(dots);
      expect(orbits[0]).toHaveLength(21);
    }
  });

  it('queues state changes to the next seam and transitions through hub phases', () => {
    const states: DotState[] = [];
    const phases: string[] = [];
    const dots = new CornerDots(container, {
      state: 'code',
      onStateChange: (s) => states.push(s),
      onPhaseChange: (p) => phases.push(p),
    });
    dots.stop();

    dots.step(0.1 * STATE_CONFIGS.code.period);
    dots.setState('think');
    expect(dots.getQueuedState()).toBe('think');

    dots.step(0.13 * STATE_CONFIGS.code.period);
    expect(dots.getTransitionPhase()).toBe('loop');

    stepUntil(dots, () => dots.getTransitionPhase() === 'out');
    expect(dots.getState()).toBe('code');
    expect(Math.abs(dots.getPhase() - 0.25)).toBeLessThan(1e-9);

    stepUntil(dots, () => dots.getTransitionPhase() === 'in');
    expect(dots.getState()).toBe('think');
    expect(dots.getQueuedState()).toBeNull();
    expect(states).toEqual(['think']);

    stepUntil(dots, () => dots.getTransitionPhase() === 'loop');
    expect(phases).toEqual(['out', 'in', 'loop']);
    expect(visibleDots(dots)).toHaveLength(3);
    dots.destroy();
  });

  it('supports immediate hub transition and idle alias', () => {
    expect(normalizeState('idle')).toBe('default');
    expect(() => normalizeState('unknown' as DotState)).toThrow(RangeError);

    const dots = new CornerDots(container, { state: 'idle' });
    dots.stop();
    expect(dots.getState()).toBe('default');

    dots.setState('search', true);
    expect(dots.getTransitionPhase()).toBe('out');
    stepUntil(dots, () => dots.getTransitionPhase() === 'loop');
    expect(dots.getState()).toBe('search');
    dots.destroy();
  });

  it('applies class hooks without static style assignments and inherits currentColor', () => {
    const dots = new CornerDots(container, { state: 'think', size: 18 });
    expect(container.classList.contains('claudian-plus-corner-dots')).toBe(true);
    expect(dots.svg.classList.contains('claudian-plus-corner-dots__svg')).toBe(true);
    expect(dots.svg.getAttribute('width')).toBe('18');
    expect(dots.svg.getAttribute('height')).toBe('18');
    expect(dots.svg.getAttribute('role')).toBe('img');
    for (const child of Array.from(dots.svg.children)) {
      expect(child.getAttribute('fill')).toBe('currentColor');
    }
    dots.destroy();
    expect(container.querySelector('svg')).toBeNull();
  });

  it('respects reduced motion changes', () => {
    let listener = null as ((e: MediaQueryListEvent) => void) | null;
    (window as unknown as { matchMedia: unknown }).matchMedia = () => ({
      matches: false,
      addEventListener: (_: string, cb: (e: MediaQueryListEvent) => void) => {
        listener = cb;
      },
      removeEventListener: () => {
        listener = null;
      },
    });

    const dots = new CornerDots(container, { state: 'think' });
    dots.setState('code');
    listener?.({ matches: true } as MediaQueryListEvent);
    expect(dots.getState()).toBe('code');
    expect(visibleDots(dots)).toHaveLength(4);

    dots.destroy();
    expect(listener).toBeNull();
  });

  it('pauses when hidden via IntersectionObserver and resumes when visible', () => {
    let observeCb = null as IntersectionObserverCallback | null;
    const disconnect = jest.fn();
    globalThis.IntersectionObserver = jest.fn((cb: IntersectionObserverCallback) => {
      observeCb = cb;
      return {
        observe: jest.fn(),
        unobserve: jest.fn(),
        disconnect,
        takeRecords: jest.fn(),
        root: null,
        rootMargin: '',
        thresholds: [],
      };
    }) as unknown as typeof IntersectionObserver;

    const rafSpy = window.requestAnimationFrame as unknown as jest.Mock;
    const cancelSpy = window.cancelAnimationFrame as unknown as jest.Mock;
    const dots = new CornerDots(container, { state: 'think' });
    const initialRafCount = rafSpy.mock.calls.length;
    expect(initialRafCount).toBe(1);

    observeCb?.([{ isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(cancelSpy).toHaveBeenCalled();

    observeCb?.([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(rafSpy.mock.calls.length).toBe(initialRafCount + 1);

    dots.destroy();
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('renders static corner-dots SVG with zero rAF overhead', () => {
    const rafSpy = window.requestAnimationFrame as unknown as jest.Mock;
    const svg = renderStaticCornerDots(container, { state: 'default', size: 18 });
    expect(svg).not.toBeNull();
    expect(rafSpy).not.toHaveBeenCalled();
    expect(svg?.getAttribute('width')).toBe('18');
    const activeDots = Array.from(svg?.children ?? []).filter(
      (el) => Number(el.getAttribute('opacity')) > 0,
    );
    expect(activeDots).toHaveLength(3);
  });
});
