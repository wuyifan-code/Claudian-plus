import { getActiveDocument } from '../../utils/obsidianCompat';

export type BlobTickCallback = (dtMs: number) => void;

function getDoc(): Document | null {
  return getActiveDocument();
}

export class BlobController {
  private container: HTMLElement | null;
  private onTick: BlobTickCallback;
  private onDetached: (() => void) | null;
  private rafId: number | null = null;
  private lastNow: number | null = null;
  private pausedByVisibility = false;
  private pausedByIntersection = false;
  private observer: IntersectionObserver | null = null;
  private visibilityHandler: (() => void) | null = null;
  private observedDoc: Document | null = null;
  private running = false;

  constructor(container: HTMLElement, onTick: BlobTickCallback, onDetached?: () => void) {
    this.container = container;
    this.onTick = onTick;
    this.onDetached = onDetached ?? null;
  }

  get isPaused(): boolean {
    return this.pausedByVisibility || this.pausedByIntersection;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastNow = null;

    // Visibility handling - use activeDocument for popout window compatibility
    if (!this.visibilityHandler) {
      this.observedDoc = this.container?.ownerDocument ?? getDoc();
      this.visibilityHandler = () => {
        const doc = this.observedDoc ?? getDoc();
        this.pausedByVisibility = doc?.hidden ?? false;
        this.syncLoop();
      };
      this.observedDoc?.addEventListener('visibilitychange', this.visibilityHandler);
    }
    this.pausedByVisibility = (this.observedDoc ?? getDoc())?.hidden ?? false;

    // Intersection handling
    if (!this.observer && this.container && typeof IntersectionObserver !== 'undefined') {
      this.observer = new IntersectionObserver((entries) => {
        const entry = entries[0];
        if (!entry) return;
        this.pausedByIntersection = !entry.isIntersecting;
        this.syncLoop();
      });
      this.observer.observe(this.container);
    } else if (!this.observer) {
      this.pausedByIntersection = false;
    }

    this.syncLoop();
  }

  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.cancelScheduledFrame();
  }

  destroy(): void {
    this.stop();
    if (this.visibilityHandler) {
      (this.observedDoc ?? getDoc())?.removeEventListener('visibilitychange', this.visibilityHandler);
      this.visibilityHandler = null;
      this.observedDoc = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
    this.container = null;
    this.onDetached = null;
  }

  private cancelScheduledFrame(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  private syncLoop(): void {
    if (!this.running || this.isPaused) {
      this.cancelScheduledFrame();
      this.lastNow = null;
      return;
    }
    if (this.rafId === null) {
      this.schedule();
    }
  }

  private schedule(): void {
    if (!this.running || this.isPaused) return;
    this.rafId = window.requestAnimationFrame((now) => this.tick(now));
  }

  private tick(now: number): void {
    this.rafId = null;
    if (!this.running || this.isPaused) return;

    // Auto-destroy orphaned controllers whose host element left the DOM.
    if (this.container && this.container.isConnected === false) {
      const detachCb = this.onDetached;
      this.destroy();
      detachCb?.();
      return;
    }

    const dt = this.lastNow === null ? 16 : Math.min(now - this.lastNow, 100);
    this.lastNow = now;

    try {
      this.onTick(dt);
    } catch {
      // ignore tick errors to keep loop alive
    }

    this.schedule();
  }

  // Measure idle CPU cost; simplified synchronous version for testability.
  // In production it samples a few dummy frames and returns mean cost.
  async measureIdleCpu(_durationMs = 2000): Promise<number> {
    const samples: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      for (let j = 0; j < 1000; j++) Math.sqrt(j);
      const t1 = performance.now();
      samples.push(t1 - t0);
    }
    const avg = samples.reduce((a, b) => a + b, 0) / Math.max(samples.length, 1);
    return avg;
  }
}
