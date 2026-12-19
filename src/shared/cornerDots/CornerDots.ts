import {
  cancelScheduledAnimationFrame,
  scheduleAnimationFrame,
  type ScheduledAnimationFrame,
} from '../../utils/animationFrame';
import { getActiveDocument } from '../../utils/obsidianCompat';

/**
 * Semantic loading animation built from analytical parametric equations with
 * seam-aware hub transitions. Adapted from sentacraft/corner-dots (MIT License).
 */

export type DotState = 'default' | 'search' | 'write' | 'read' | 'code' | 'think';

/** Any accepted state name; 'idle' is an alias for 'default'. */
export type DotStateInput = DotState | 'idle';

export type TransitionPhase = 'in' | 'loop' | 'out';

export type TransitionMode = 'hub' | 'cut';

export interface CornerDotsOptions {
  /** Initial semantic state (default: 'default'). */
  state?: DotStateInput;
  /** Rendered pixel size (default: 48). */
  size?: number;
  /** Dot fill color (default: 'currentColor'). */
  color?: string;
  /** Playback speed multiplier, applied to loops and transitions (default: 1). */
  speed?: number;
  /** Respect prefers-reduced-motion media query (default: true). */
  respectReducedMotion?: boolean;
  /** 'hub' collapses and blooms through the center, 'cut' switches directly (default: 'hub'). */
  transitionMode?: TransitionMode;
  /** Duration of the 'out' phase in seconds at speed 1 (default: 0.18). */
  outDuration?: number;
  /** Duration of the 'in' phase in seconds at speed 1 (default: 0.22). */
  inDuration?: number;
  /** Callback fired when the displayed state changes. */
  onStateChange?: (state: DotState) => void;
  /** Callback fired when the transition phase changes. */
  onPhaseChange?: (phase: TransitionPhase) => void;
}

export interface DotSample {
  cx: number;
  cy: number;
  rx: number;
  ry: number;
  opacity: number;
}

export interface StateConfig {
  /** Visual loop duration in seconds. */
  period: number;
  /** Normalized phase points [0, 1) where outgoing transitions are cleanest. */
  seams: number[];
  /** Number of active dot primitives (3 or 4). */
  dots: number;
}

export const STATE_CONFIGS: Record<DotState, StateConfig> = {
  default: { period: 1.3333, seams: [0, 0.5], dots: 3 },
  search: { period: 0.6667, seams: [0, 0.5], dots: 3 },
  write: { period: 2.0000, seams: [0, 0.333, 0.667], dots: 3 },
  read: { period: 2.0000, seams: [0, 0.5], dots: 3 },
  code: { period: 2.5000, seams: [0, 0.25, 0.5, 0.75], dots: 4 },
  think: { period: 3.6667, seams: [0, 0.5], dots: 3 },
};

/** Pose at the viewBox center (24, 24) that all dots share midway through a hub transition. */
export const HUB: Readonly<DotSample> = Object.freeze({
  cx: 24,
  cy: 24,
  rx: 4.1,
  ry: 4.1,
  opacity: 1,
});

/**
 * Map the 'idle' alias to 'default' and return known state names unchanged.
 * Throws a RangeError for anything else.
 */
export function normalizeState(state: DotStateInput): DotState {
  if (state === 'idle') return 'default';
  if (!Object.hasOwn(STATE_CONFIGS, state)) {
    throw new RangeError(`Unknown CornerDots state: "${String(state)}"`);
  }
  return state;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const TAU = 2 * Math.PI;
const CORNER_DOTS_CONTAINER_CLASS = 'claudian-plus-corner-dots';
const CORNER_DOTS_SVG_CLASS = 'claudian-plus-corner-dots__svg';
const CORNER_DOTS_DOT_CLASS = 'claudian-plus-corner-dots__dot';

// This form returns exactly `a` at t = 0 and exactly `b` at t = 1.
function lerp(a: number, b: number, t: number): number {
  return (1 - t) * a + t * b;
}

function dot(cx: number, cy: number, rx: number, ry = rx): DotSample {
  return { cx, cy, rx, ry, opacity: 1 };
}

// Each model maps loop position u to dot poses in a 48x48 viewBox centered at (24, 24).
// u is in [0, 1), except for 'search', whose dot identities repeat every 3 loops.
const MODELS: Record<DotState, (u: number) => DotSample[]> = {
  // Depth breath: the outer dots glide inward and shrink while the center dot grows
  default(u) {
    let w = 0.5 - 0.5 * Math.cos(TAU * u);
    w = w * w * (3 - 2 * w);
    const spread = lerp(16.2, 11.2, w);
    const r = lerp(4.2, 2.85, w);
    return [dot(24 - spread, 24, r), dot(24, 24, lerp(2.85, 4.15, w)), dot(24 + spread, 24, r)];
  },

  // Carousel: one large dot sweeps right in front while two small ones return behind
  search(u) {
    return [0, 2 / 3, 1 / 3].map((offset) => {
      const a = TAU * (u / 3 + offset);
      // Smooth monotone time warp: the front half takes 1 loop, the back half takes 2
      const orbit =
        a + (Math.PI / 6) * (1 - Math.cos(a)) + (Math.PI / (6 * Math.sqrt(3))) * Math.sin(a);
      const back = (1 - Math.sin(orbit)) / 2;
      return dot(24 - 15.8 * Math.cos(orbit), 24, 4.15 - 2 * back ** 3);
    });
  },

  // Keycaps: tight left-to-right double-hop ripple with mid-air stretch and landing squash
  write(u) {
    const r0 = 4.34;
    const floor = 28.65;
    const t1 = 0.345;
    const t2 = 0.686;
    return [0, 1, 2].map((k) => {
      const x = 6.95 + 17.05 * k;
      const t = (u + 0.026 - k / 12 + 1) % 1;
      if (t < t1) {
        const q = t / t1;
        const s = Math.sin(Math.PI * q);
        const sq = Math.max(0, (q - 0.72) / 0.28);
        return dot(x, floor - 15.48 * Math.pow(s, 1.35), r0, r0 + 1.29 * s - 1.09 * sq * sq);
      }
      if (t < t2) {
        const q = (t - t1) / (t2 - t1);
        const s = Math.sin(Math.PI * q);
        const sq = Math.max(0, (0.22 - q) / 0.22);
        return dot(x, floor - 13.5 * Math.pow(s, 1.35), r0, r0 + 1.24 * s - 1.09 * sq * sq);
      }
      return dot(x, floor, r0, r0);
    });
  },

  // Star: three dots swing along axes 60 degrees apart, shrinking sharply through the center
  read(u) {
    return [30, 90, -30].map((degrees, k) => {
      const th = TAU * (u + 0.67 - k / 6);
      const swing = Math.sin(th);
      const axis = (degrees * Math.PI) / 180;
      const rad = 0.7 + 4.18 * Math.abs(Math.sin(th + 0.134));
      return dot(24 + 15.24 * swing * Math.cos(axis), 24 + 15.24 * swing * Math.sin(axis), rad);
    });
  },

  // Square: four beats, each swapping one diagonal pair along bowed arcs while the other rests
  code(u) {
    const beat = Math.floor(u * 4);
    const t = Math.min(1, Math.max(0, u * 4 - beat));
    const eased = t * t * t * (t * (6 * t - 15) + 10);
    const corners: [number, number][] = [
      [-11.73, -11.9],
      [11.73, -11.9],
      [11.73, 11.9],
      [-11.73, 11.9],
    ];
    return corners.map(([x, y], k) => {
      const pair = k % 2;
      const done = Math.floor((beat + 1 - pair) / 2);
      const sign = done % 2 === 1 ? -1 : 1;
      const sx = x * sign;
      const sy = y * sign;
      const theta = beat % 2 === pair ? Math.PI * eased : 0;
      const rot = pair === 0 ? -1 : 1;
      const ca = Math.cos(theta);
      const sa = Math.sin(theta);
      return dot(
        24 + sx * ca - rot * 0.1 * sy * sa,
        24 + sy * ca + rot * 0.81 * sx * sa,
        4.4 + 0.34 * sa * sa,
      );
    });
  },

  // Gyroscope ring: three dots 120 degrees apart on one 3D ring, spinning two eased turns
  // while pitching forward on turn 1 and backward on turn 2 under perspective projection
  think(u) {
    const R = 16.26;
    const d = 64.27;
    const r0 = 3.62;
    const half = u < 0.5 ? 0 : 1;
    const s = (u * 2) % 1;
    const spin = 2.475 - TAU * (half + s - (0.383 * Math.sin(TAU * s)) / TAU);
    const bell = Math.sin(Math.PI * s) ** 2 * Math.exp(-0.5 * ((s - 0.365) / 0.182) ** 2);
    const alpha = ((half === 0 ? -37.37 : 32.05) * Math.PI * bell) / 180;
    const sa = Math.sin(alpha);
    const ca = Math.cos(alpha);
    return [0, 1, 2].map((k) => {
      const ph = spin + (k * TAU) / 3;
      const X = R * Math.cos(ph);
      const Zp = R * Math.sin(ph);
      const Y = -Zp * sa;
      const Z = Zp * ca;
      const sc = d / (d - Z);
      return dot(24 + X * sc, 24 + Y * sc, r0 * sc);
    });
  },
};

function identityLoops(state: DotState): number {
  return state === 'search' ? 3 : 1;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function easeOutCubic(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}

function lerpSample(a: DotSample, b: DotSample, t: number): DotSample {
  return {
    cx: lerp(a.cx, b.cx, t),
    cy: lerp(a.cy, b.cy, t),
    rx: lerp(a.rx, b.rx, t),
    ry: lerp(a.ry, b.ry, t),
    opacity: lerp(a.opacity, b.opacity, t),
  };
}

/**
 * Evaluate dot poses at loop position `u` (any real number; one unit is one loop).
 * Dot identity is continuous across loop wraps, so trails and orbits stay unbroken.
 */
export function evaluateState(state: DotStateInput, u: number): DotSample[] {
  const name = normalizeState(state);
  const loops = identityLoops(name);
  return MODELS[name](u - Math.floor(u / loops) * loops);
}

/**
 * Evaluate one half of a hub transition at `progress` in [0, 1].
 * 'out' collapses the pose at `seamPhase` into HUB (cubic ease-in-out).
 * 'in' blooms from HUB into the pose at phase 0 (cubic ease-out); `seamPhase` is ignored.
 */
export function evaluateHubTransition(
  state: DotStateInput,
  direction: 'in' | 'out',
  progress: number,
  seamPhase = 0,
): DotSample[] {
  const t = Math.min(1, Math.max(0, progress));
  if (direction === 'out') {
    const e = easeInOutCubic(t);
    return evaluateState(state, seamPhase).map((pose) => lerpSample(pose, HUB, e));
  }
  const e = easeOutCubic(t);
  return evaluateState(state, 0).map((pose) => lerpSample(HUB, pose, e));
}

/** Precompute closed orbit polylines for each dot in the canonical 48x48 viewBox. */
export function sampleOrbits(state: DotStateInput, samples = 240): [number, number][][] {
  const name = normalizeState(state);
  const loops = identityLoops(name);
  const orbits: [number, number][][] = Array.from({ length: STATE_CONFIGS[name].dots }, () => []);
  for (let i = 0; i <= samples; i++) {
    evaluateState(name, (i / samples) * loops).forEach((pose, k) => {
      orbits[k].push([pose.cx, pose.cy]);
    });
  }
  return orbits;
}

function nextSeamAfter(phase: number, seams: number[]): number {
  let best = Infinity;
  for (const seam of seams) {
    const candidate = Math.floor(phase - seam + 1e-9) + 1 + seam;
    if (candidate < best) best = candidate;
  }
  return best;
}

function resolveDocument(container: Element): Document | null {
  const doc = (container as { ownerDocument?: Document | null }).ownerDocument ?? getActiveDocument();
  if (!doc || typeof doc.createElementNS !== 'function') {
    return null;
  }
  return doc;
}

function createCornerDotsSvgDom(
  container: Element,
  doc: Document,
  size: number,
  color: string,
): { svg: SVGSVGElement; dotEls: SVGEllipseElement[] } {
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('role', 'img');
  svg.classList?.add(CORNER_DOTS_SVG_CLASS);

  const dotEls: SVGEllipseElement[] = [];
  for (let i = 0; i < 4; i++) {
    const el = doc.createElementNS(SVG_NS, 'ellipse');
    el.setAttribute('fill', color);
    el.classList?.add(CORNER_DOTS_DOT_CLASS);
    svg.appendChild(el);
    dotEls.push(el);
  }

  container.classList?.add(CORNER_DOTS_CONTAINER_CLASS);
  container.appendChild(svg);
  return { svg, dotEls };
}

function paintDotSamples(dotEls: SVGEllipseElement[], rawPose: DotSample[]): void {
  // Paint order is document order, so ascending rx puts larger (nearer) dots on top.
  const pose = [...rawPose].sort((a, b) => a.rx - b.rx);
  const unused = dotEls.length - pose.length;

  for (let i = 0; i < dotEls.length; i++) {
    const el = dotEls[i];
    const sample = i < unused ? { ...HUB, rx: 0, ry: 0, opacity: 0 } : pose[i - unused];
    el.setAttribute('cx', sample.cx.toFixed(2));
    el.setAttribute('cy', sample.cy.toFixed(2));
    el.setAttribute('rx', sample.rx.toFixed(2));
    el.setAttribute('ry', sample.ry.toFixed(2));
    el.setAttribute('opacity', sample.opacity.toFixed(3));
  }
}

export interface StaticCornerDotsOptions {
  /** Semantic state pose to snapshot (default: 'default'). */
  state?: DotStateInput;
  /** Rendered pixel size (default: 48). */
  size?: number;
  /** Dot fill color (default: 'currentColor'). */
  color?: string;
  /** Normalized loop position in [0, 1) (default: 0). */
  phase?: number;
}

/**
 * Renders a static CornerDots SVG with zero rAF loops, observers, or listeners.
 * Used for stored/completed thinking headers and execution detail summaries.
 */
export function renderStaticCornerDots(
  container: Element,
  options: StaticCornerDotsOptions = {},
): SVGSVGElement | null {
  const state = normalizeState(options.state ?? 'default');
  const doc = resolveDocument(container);
  if (!doc) return null;

  const size = options.size ?? 48;
  const color = options.color ?? 'currentColor';
  const phase = Number.isFinite(options.phase) ? (options.phase ?? 0) : 0;

  const { svg, dotEls } = createCornerDotsSvgDom(container, doc, size, color);
  svg.setAttribute('aria-label', `Loading: ${state}`);
  paintDotSamples(dotEls, evaluateState(state, phase));
  return svg;
}

/**
 * Mount a pure-SVG, seam-aware, continuous-time CornerDots loader into any DOM element.
 *
 * In 'hub' mode a state change runs loop -> out -> in -> loop: it waits for a
 * seam, collapses into HUB, switches state there, and blooms into the next loop.
 */
export class CornerDots {
  public readonly svg: SVGSVGElement;
  private readonly container: Element;
  private readonly ownerDoc: Document;
  private readonly ownerWindow: Window | null;
  private currentState: DotState;
  private queuedState: DotState | null = null;
  // Set when the queued state should start without waiting for a seam
  private queuedImmediate = false;
  private speed = 1;
  private transitionMode: TransitionMode;
  private readonly outDuration: number;
  private readonly inDuration: number;
  private reducedMotion = false;
  private motionQuery?: MediaQueryList;
  private visibilityHandler: (() => void) | null = null;
  private observer: IntersectionObserver | null = null;
  private pausedByVisibility = false;
  private pausedByIntersection = false;
  private onStateChange?: (state: DotState) => void;
  private onPhaseChange?: (phase: TransitionPhase) => void;

  // Loop position in unwrapped loop units; frozen during 'out'
  private phase = 0;
  private transitionPhase: TransitionPhase = 'loop';
  // Seconds spent in the current 'out' or 'in' phase
  private elapsed = 0;
  private scheduledFrame: ScheduledAnimationFrame | null = null;
  private lastTs = 0;
  // Set by stop(), so visibility or motion preference changes do not restart a paused loader
  private stopped = false;
  private destroyed = false;

  private dotEls: SVGEllipseElement[] = [];

  constructor(container: Element, options: CornerDotsOptions = {}) {
    // Validate before touching the DOM so a bad state leaves no orphan SVG
    this.currentState = normalizeState(options.state ?? 'default');
    this.setSpeed(options.speed ?? 1);
    this.transitionMode = options.transitionMode ?? 'hub';
    this.outDuration = Math.max(0, options.outDuration ?? 0.18);
    this.inDuration = Math.max(0, options.inDuration ?? 0.22);
    this.onStateChange = options.onStateChange;
    this.onPhaseChange = options.onPhaseChange;

    const doc = resolveDocument(container);
    if (!doc) {
      throw new Error('CornerDots requires a valid owner or active Document.');
    }
    this.container = container;
    this.ownerDoc = doc;
    this.ownerWindow = doc.defaultView ?? null;

    const color = options.color ?? 'currentColor';
    const size = options.size ?? 48;
    const { svg, dotEls } = createCornerDotsSvgDom(container, doc, size, color);
    svg.setAttribute('aria-label', `Loading: ${this.currentState}`);
    this.svg = svg;
    this.dotEls = dotEls;

    if ((options.respectReducedMotion ?? true) && this.ownerWindow) {
      this.motionQuery = this.ownerWindow.matchMedia?.('(prefers-reduced-motion: reduce)');
      this.motionQuery?.addEventListener?.('change', this.onMotionChange);
      this.reducedMotion = this.motionQuery?.matches === true;
    }

    this.attachVisibilityGates();
    this.render();
    if (!this.reducedMotion) this.start();
  }

  /**
   * Request a state change. By default it starts at the next seam of the current
   * loop; `immediate` starts it from the current pose. A request made during
   * 'out' or 'in' replaces the queued state without interrupting the transition.
   * Throws a RangeError for an unknown state.
   */
  public setState(next: DotStateInput, immediate = false): void {
    const state = normalizeState(next);

    // A static or paused reduced-motion indicator never reaches a seam, so switch directly
    if (this.reducedMotion && this.scheduledFrame === null) {
      this.showStatic(state);
      return;
    }

    this.queuedState = state === this.currentState ? null : state;
    this.queuedImmediate = immediate && this.queuedState !== null;

    if (this.queuedImmediate && this.transitionPhase === 'loop') {
      this.beginTransition();
      this.render();
    }
  }

  /** Values below 0.05 are raised to 0.05; non-finite values are ignored. */
  public setSpeed(speed: number): void {
    if (!Number.isFinite(speed)) return;
    this.speed = Math.max(0.05, speed);
  }

  /** Applies to the next transition; one already in progress finishes as started. */
  public setTransitionMode(mode: TransitionMode): void {
    this.transitionMode = mode;
  }

  public setSize(size: number): void {
    this.svg.setAttribute('width', String(size));
    this.svg.setAttribute('height', String(size));
  }

  public setColor(color: string): void {
    for (const el of this.dotEls) el.setAttribute('fill', color);
  }

  public getState(): DotState {
    return this.currentState;
  }

  public getQueuedState(): DotState | null {
    return this.queuedState;
  }

  /** Loop position in [0, 1). Holds the seam value during 'out' and 0 during 'in'. */
  public getPhase(): number {
    return this.phase - Math.floor(this.phase);
  }

  public getTransitionPhase(): TransitionPhase {
    return this.transitionPhase;
  }

  /** Start the animation frame loop. Does nothing after destroy(). */
  public start(): void {
    if (this.destroyed) return;
    this.stopped = false;
    this.syncFrameLoop();
  }

  public stop(): void {
    this.stopped = true;
    this.clearScheduledFrame();
  }

  /** Stop for good, release listeners/observers, and remove the SVG. */
  public destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.stop();
    this.detachVisibilityGates();
    this.motionQuery?.removeEventListener?.('change', this.onMotionChange);
    this.svg.remove();
    this.container.classList?.remove(CORNER_DOTS_CONTAINER_CLASS);
  }

  /**
   * Advance the animation by `dt` seconds and render. `start()` calls this every
   * frame; call it directly (after `stop()`) to drive time yourself.
   *
   * In 'hub' mode, time left over at a phase boundary carries into the next phase.
   * In 'cut' mode, a step that reaches the switching seam ends there: the new state
   * is rendered at phase 0 and the rest of `dt` is discarded.
   */
  public step(dt: number): void {
    let remaining = Number.isFinite(dt) ? Math.max(0, dt) * this.speed : 0;

    for (;;) {
      if (this.transitionPhase === 'loop') {
        const { period, seams } = STATE_CONFIGS[this.currentState];
        const end = this.phase + remaining / period;
        if (this.queuedState === null) {
          this.phase = end;
          break;
        }
        const start = this.queuedImmediate ? this.phase : nextSeamAfter(this.phase, seams);
        if (start > end + 1e-9) {
          this.phase = end;
          break;
        }
        remaining = Math.max(0, remaining - (start - this.phase) * period);
        this.phase = start;
        const cut = this.transitionMode === 'cut';
        this.beginTransition();
        if (cut) break;
      } else {
        const duration = this.transitionPhase === 'out' ? this.outDuration : this.inDuration;
        const left = duration - this.elapsed;
        if (remaining < left) {
          this.elapsed += remaining;
          break;
        }
        remaining -= left;
        if (this.transitionPhase === 'out') this.enterIn();
        else this.enterLoop();
      }
    }

    this.render();
  }

  private isPausedByGate(): boolean {
    return this.pausedByVisibility || this.pausedByIntersection;
  }

  private attachVisibilityGates(): void {
    if (!this.visibilityHandler && typeof this.ownerDoc.addEventListener === 'function') {
      this.visibilityHandler = () => {
        this.pausedByVisibility = this.ownerDoc.hidden === true;
        this.syncFrameLoop();
      };
      this.ownerDoc.addEventListener('visibilitychange', this.visibilityHandler);
      this.pausedByVisibility = this.ownerDoc.hidden === true;
    }

    if (!this.observer && typeof IntersectionObserver !== 'undefined') {
      try {
        this.observer = new IntersectionObserver((entries: IntersectionObserverEntry[]) => {
          const entry = entries[0];
          if (!entry) return;
          this.pausedByIntersection = !entry.isIntersecting;
          this.syncFrameLoop();
        });
        this.observer.observe(this.container);
      } catch {
        // Non-DOM test containers cannot be observed; keep intersection unpaused.
        this.observer = null;
        this.pausedByIntersection = false;
      }
    }
  }

  private detachVisibilityGates(): void {
    if (this.visibilityHandler && typeof this.ownerDoc.removeEventListener === 'function') {
      this.ownerDoc.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  private syncFrameLoop(): void {
    if (this.destroyed || this.stopped || this.reducedMotion || this.isPausedByGate()) {
      this.clearScheduledFrame();
      this.lastTs = 0;
      return;
    }
    if (this.scheduledFrame !== null) return;
    const win = this.ownerWindow;
    if (!win) return;

    this.lastTs = performance.now();
    const tick = () => {
      if (this.destroyed || this.stopped || this.reducedMotion || this.isPausedByGate()) {
        this.scheduledFrame = null;
        return;
      }
      if ((this.container as { isConnected?: boolean }).isConnected === false) {
        this.destroy();
        return;
      }
      // Schedule first: a throwing callback cannot end the loop, and stop() can still cancel it.
      this.scheduledFrame = scheduleAnimationFrame(tick, win);
      const now = performance.now();
      const dt = Math.min(0.1, Math.max(0, (now - this.lastTs) / 1000));
      this.lastTs = now;
      this.step(dt);
    };
    this.scheduledFrame = scheduleAnimationFrame(tick, win);
  }

  private clearScheduledFrame(): void {
    if (this.scheduledFrame === null) return;
    cancelScheduledAnimationFrame(this.scheduledFrame);
    this.scheduledFrame = null;
  }

  private readonly onMotionChange = (event: MediaQueryListEvent): void => {
    this.reducedMotion = event.matches;
    if (!event.matches) {
      this.syncFrameLoop();
    } else if (this.scheduledFrame !== null) {
      this.clearScheduledFrame();
      this.showStatic(this.queuedState ?? this.currentState);
    }
  };

  // Leave the loop: either cut to the queued state or start collapsing
  private beginTransition(): void {
    const next = this.queuedState;
    if (next === null) return;
    this.queuedImmediate = false;

    if (this.transitionMode === 'cut') {
      this.queuedState = null;
      this.currentState = next;
      this.phase = 0;
      this.announceState();
      return;
    }

    this.elapsed = 0;
    this.transitionPhase = 'out';
    this.onPhaseChange?.('out');
  }

  // At the hub: swap states and start blooming
  private enterIn(): void {
    const next = this.queuedState ?? this.currentState;
    const changed = next !== this.currentState;
    this.currentState = next;
    this.queuedState = null;
    this.queuedImmediate = false;
    this.phase = 0;
    this.elapsed = 0;
    this.transitionPhase = 'in';
    if (changed) this.announceState();
    this.onPhaseChange?.('in');
  }

  private enterLoop(): void {
    this.phase = 0;
    this.elapsed = 0;
    this.transitionPhase = 'loop';
    this.onPhaseChange?.('loop');
  }

  private showStatic(state: DotState): void {
    const changed = state !== this.currentState;
    const wasTransitioning = this.transitionPhase !== 'loop';
    this.currentState = state;
    this.queuedState = null;
    this.queuedImmediate = false;
    this.phase = 0;
    this.elapsed = 0;
    this.transitionPhase = 'loop';
    this.render();
    if (changed) this.announceState();
    if (wasTransitioning) this.onPhaseChange?.('loop');
  }

  private announceState(): void {
    this.svg.setAttribute('aria-label', `Loading: ${this.currentState}`);
    this.onStateChange?.(this.currentState);
  }

  private currentPose(): DotSample[] {
    if (this.transitionPhase === 'loop') {
      return evaluateState(this.currentState, this.phase);
    }
    const duration = this.transitionPhase === 'out' ? this.outDuration : this.inDuration;
    const progress = duration > 0 ? this.elapsed / duration : 1;
    return evaluateHubTransition(this.currentState, this.transitionPhase, progress, this.phase);
  }

  private render(): void {
    paintDotSamples(this.dotEls, this.currentPose());
  }
}
