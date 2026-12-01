import { getActiveDocument } from '../../utils/obsidianCompat';
import { BlobController } from './BlobController';
import { lerpPoly } from './BlobEyeMorph';
import { calcSquash, mapToSmallCircle } from './BlobFollow';
import { getOverlayForState } from './BlobOverlays';
import { BlobRenderer } from './BlobRenderer';
import { createSpring, stepSpringWithSubsteps } from './BlobSpring';
import { BlobStateMachine } from './BlobStateMachine';
import { EYES } from './geometry';
import type { BlobEvent, BlobState } from './types';

// Eye indices verified against geometry.ts centroids (viewBox center ≈ 114, 114):
// 10 = centered neutral, 17 = gentle look right, 19 = gentle look left-down,
// 1 = soft look down, 4 = happy squint, 14 = playful wink, 7 = curious up-right,
// 8 = look left, 2 = big excited eyes.
const STATE_EYE: Record<BlobState, number> = {
  idle: 10,
  listening: 10,
  thinking: 7,
  writing: 1,
  error: 13,
  celebrate: 4,
};

const EYE_PLAYLIST: Record<BlobState, number[]> = {
  idle: [10, 17, 10, 19, 10, 4, 10, 14, 10, 1],
  listening: [10, 17, 10, 19, 10],
  thinking: [7, 8, 17, 10, 7, 14],
  writing: [1, 19, 10, 1, 17],
  error: [13, 8, 13, 19],
  celebrate: [4, 2, 14, 4],
};

const EYE_HOLD_MS: Record<BlobState, [number, number]> = {
  idle: [3600, 6400],
  listening: [2600, 4400],
  thinking: [2000, 3600],
  writing: [1800, 3200],
  error: [2000, 3400],
  celebrate: [1400, 2400],
};

const POINTER_RECT_CACHE_MS = 250;

function rand(a: number, b: number): number {
  return a + Math.random() * (b - a);
}

export interface BlobEngine {
  setEvent(event: BlobEvent): void;
  setState(state: BlobState): void;
  setSize(size: 'small' | 'large'): void;
  pause(): void;
  resume(): void;
  destroy(): void;
  measureIdleCpu(ms?: number): Promise<number>;
  getState(): BlobState;
}

export function createBlobEngine(
  container: HTMLElement,
  opts?: { size?: 'small' | 'large'; initialState?: BlobState; followPointer?: boolean },
): BlobEngine {
  const machine = new BlobStateMachine(opts?.initialState ?? 'idle');
  const renderer = new BlobRenderer();
  renderer.mount(container);
  if (opts?.size === 'small') container.classList.add('claudian-plus-blob--small');

  const svgEl = renderer.getSvgEl();
  const overlayEl = renderer.getOverlayEl();
  let lastTransform = '';
  let lastOverlayKind: string | null = null;

  let currentEyeIdx = STATE_EYE[machine.state];
  let targetEyeIdx = currentEyeIdx;
  let eyePlaylistIdx = 0;

  // Sub-stepped springs tuned for soft, organic gel motion (no frantic snapping).
  const eyeSpring = createSpring(4.8, 0.88, 1, 1);
  const scaleSpring = createSpring(3.4, 0.78, 1, 1);
  const squashSpring = createSpring(6.2, 0.68, 1, 1);
  const txSpring = createSpring(3.2, 0.85, 1, 0);
  const tySpring = createSpring(3.4, 0.82, 1, 0);
  const rotSpring = createSpring(3.6, 0.82, 1, 0);
  const gazeXSpring = createSpring(5.5, 0.82, 1, 0);
  const gazeYSpring = createSpring(5.5, 0.82, 1, 0);

  let eyeUntil = performance.now() + rand(...(EYE_HOLD_MS[machine.state] ?? [3600, 6400]));
  let blinkUntil = performance.now() + rand(3200, 6800);
  let isBlinking = false;
  let blinkEnd = 0;
  let blinkProgress = 0;
  let doubleBlinkQueued = false;
  let microTiltUntil = performance.now() + rand(5500, 10500);
  let microTiltDeg = 0;
  let reactUntil = 0;
  let eyesDirty = true;

  // Pointer follow: buffer raw coords on pointermove with zero layout reads;
  // refresh cached bounding rects lazily at most every 250ms inside rAF.
  const followPointer = opts?.followPointer ?? false;
  let rawClientX = 0;
  let rawClientY = 0;
  let pointerMoved = false;
  let pointerX = 0;
  let pointerY = 0;
  let hasPointer = false;
  let rectCacheAt = 0;
  let cachedInputTop = 0;
  let cachedCenterX = 0;
  let cachedCenterY = 0;
  let cachedHasBox = false;
  let pointerHandler: ((e: PointerEvent) => void) | null = null;
  let leaveHandler: (() => void) | null = null;
  let clickHandler: (() => void) | null = null;
  let pointerDoc: Document | null = null;

  const setTargetEye = (nextIdx: number) => {
    if (nextIdx === targetEyeIdx) return;
    currentEyeIdx = targetEyeIdx;
    targetEyeIdx = nextIdx;
    eyeSpring.x = 0;
    eyeSpring.v = 0;
    eyeSpring.t = 1;
    eyesDirty = true;
  };

  if (followPointer && typeof window !== 'undefined') {
    pointerHandler = (e: PointerEvent) => {
      rawClientX = e.clientX;
      rawClientY = e.clientY;
      pointerMoved = true;
    };
    leaveHandler = () => {
      pointerMoved = false;
      if (hasPointer) {
        hasPointer = false;
        pointerX = 0;
        pointerY = 0;
        eyesDirty = true;
      }
    };
    clickHandler = () => {
      // Playful gel hop + happy squint when the user pokes the welcome bot.
      tySpring.v -= 42;
      squashSpring.v += 1.6;
      scaleSpring.v -= 0.6;
      setTargetEye(Math.random() < 0.35 ? 14 : 4);
      reactUntil = performance.now() + 1200;
      eyeUntil = reactUntil + rand(2200, 4200);
    };
  }

  let listenersAttached = false;
  const attachPointerListeners = () => {
    if (listenersAttached || !pointerHandler || typeof window === 'undefined') return;
    window.addEventListener('pointermove', pointerHandler, { passive: true });
    if (leaveHandler) {
      window.addEventListener('pointerleave', leaveHandler);
      pointerDoc = container.ownerDocument ?? getActiveDocument();
      pointerDoc?.addEventListener('pointerleave', leaveHandler);
    }
    if (clickHandler) {
      container.addEventListener('click', clickHandler);
    }
    listenersAttached = true;
  };
  const detachPointerListeners = () => {
    if (!listenersAttached || !pointerHandler || typeof window === 'undefined') return;
    window.removeEventListener('pointermove', pointerHandler);
    if (leaveHandler) {
      window.removeEventListener('pointerleave', leaveHandler);
      (pointerDoc ?? container.ownerDocument ?? getActiveDocument())?.removeEventListener('pointerleave', leaveHandler);
    }
    if (clickHandler) {
      container.removeEventListener('click', clickHandler);
    }
    pointerDoc = null;
    pointerMoved = false;
    hasPointer = false;
    pointerX = 0;
    pointerY = 0;
    listenersAttached = false;
  };
  if (followPointer && typeof window !== 'undefined') {
    attachPointerListeners();
  }

  let destroyed = false;
  const cleanupAll = () => {
    if (destroyed) return;
    destroyed = true;
    detachPointerListeners();
    controller.destroy();
    renderer.unmount();
  };

  const controller = new BlobController(container, (dt) => {
    const now = performance.now();
    const dtSec = dt / 1000;
    const state = machine.state;

    // Resolve buffered pointer coordinates with throttled layout reads.
    if (followPointer && pointerMoved) {
      pointerMoved = false;
      if (now - rectCacheAt >= POINTER_RECT_CACHE_MS) {
        rectCacheAt = now;
        const doc = container.ownerDocument ?? getActiveDocument();
        const inputEl = doc?.querySelector('.claudian-plus-input-wrapper') ?? null;
        cachedInputTop = inputEl?.getBoundingClientRect().top ?? window.innerHeight * 0.7;
        const rect = container.getBoundingClientRect();
        cachedHasBox = rect.width > 0 || rect.height > 0;
        cachedCenterX = rect.left + rect.width * 0.5;
        cachedCenterY = rect.top + rect.height * 0.5;
      }
      if (rawClientY > cachedInputTop) {
        if (hasPointer) {
          hasPointer = false;
          pointerX = 0;
          pointerY = 0;
        }
      } else if (cachedHasBox) {
        const mapped = mapToSmallCircle(
          (rawClientX - cachedCenterX) * 0.045,
          (rawClientY - cachedCenterY) * 0.045,
          7,
        );
        pointerX = mapped.x;
        pointerY = mapped.y;
        hasPointer = true;
      }
    }

    // Calm eye playlist cycling (return to neutral 10 while tracking pointer unless reacting to click).
    if (followPointer && hasPointer && now >= reactUntil && state === 'idle') {
      if (targetEyeIdx !== 10) {
        setTargetEye(10);
      }
    } else if (now >= eyeUntil && now >= reactUntil) {
      const playlist = EYE_PLAYLIST[state] ?? [STATE_EYE[state]];
      eyePlaylistIdx = (eyePlaylistIdx + 1) % playlist.length;
      const nextIdx = playlist[eyePlaylistIdx];
      setTargetEye(nextIdx);
      const hold = EYE_HOLD_MS[state] ?? [3600, 6400];
      // Hold expressive glances slightly shorter than the calm neutral home pose.
      const isNeutral = nextIdx === 10;
      eyeUntil = now + (isNeutral ? rand(hold[0], hold[1]) : rand(1800, 3000));
    }

    // Occasional gentle curious head-tilt during idle
    if (state === 'idle' && now >= microTiltUntil) {
      microTiltDeg = microTiltDeg === 0 ? (Math.random() < 0.5 ? -3.2 : 3.2) : 0;
      microTiltUntil = now + (microTiltDeg === 0 ? rand(5500, 10000) : rand(1800, 3200));
    } else if (state !== 'idle') {
      microTiltDeg = 0;
    }

    // Natural blink with occasional cute double-blink
    if (!isBlinking && now >= blinkUntil) {
      isBlinking = true;
      blinkEnd = now + 150;
      if (doubleBlinkQueued) {
        doubleBlinkQueued = false;
        blinkUntil = now + rand(3400, 7200);
      } else if (Math.random() < 0.22) {
        doubleBlinkQueued = true;
        blinkUntil = now + 260;
      } else {
        blinkUntil = now + rand(3400, 7200);
      }
      eyesDirty = true;
    }
    if (isBlinking) {
      eyesDirty = true;
      if (now >= blinkEnd) {
        isBlinking = false;
        blinkProgress = 0;
      } else {
        const p = (now - (blinkEnd - 150)) / 150;
        const tri = p < 0.5 ? p * 2 : 2 - p * 2;
        blinkProgress = tri * tri * (3 - 2 * tri);
      }
    }

    // Organic breathing & state motion targets (calm, unhurried frequencies)
    const breath = Math.sin(now * 0.0018);
    if (state === 'idle') {
      // Volume-preserving subtle gel breathing + slow float
      scaleSpring.t = 1 - breath * 0.016;
      squashSpring.t = 1 + breath * 0.02;
      txSpring.t = Math.sin(now * 0.00055) * 1.4;
      tySpring.t = Math.sin(now * 0.0018 - 0.6) * 1.6;
      rotSpring.t = Math.sin(now * 0.00045) * 1.4 + microTiltDeg;
    } else if (state === 'listening') {
      scaleSpring.t = 1 - breath * 0.012;
      squashSpring.t = 1 + breath * 0.016;
      txSpring.t = Math.sin(now * 0.0008) * 1.2;
      tySpring.t = -0.8;
      rotSpring.t = Math.sin(now * 0.0007) * 1.4;
    } else if (state === 'thinking') {
      scaleSpring.t = 1 + Math.sin(now * 0.0016) * 0.028;
      squashSpring.t = 1 + Math.cos(now * 0.0014) * 0.032;
      txSpring.t = Math.sin(now * 0.0012) * 2.4;
      tySpring.t = Math.cos(now * 0.001) * 1.8;
      rotSpring.t = Math.sin(now * 0.0009) * 2.8;
    } else if (state === 'writing') {
      scaleSpring.t = 1 + Math.sin(now * 0.0022) * 0.022;
      squashSpring.t = 1;
      txSpring.t = Math.sin(now * 0.0018) * 1.5;
      tySpring.t = Math.sin(now * 0.0016) * 1.0;
      rotSpring.t = Math.sin(now * 0.0012) * 1.5;
    } else if (state === 'celebrate') {
      scaleSpring.t = 1 + Math.sin(now * 0.0036) * 0.05;
      squashSpring.t = 1 + Math.cos(now * 0.0036) * 0.05;
      rotSpring.t = Math.sin(now * 0.0036) * 5.5;
      txSpring.t = 0;
      tySpring.t = Math.sin(now * 0.0036) * -3.5;
    } else if (state === 'error') {
      scaleSpring.t = 1;
      squashSpring.t = 1 + Math.sin(now * 0.007) * 0.03;
      txSpring.t = Math.sin(now * 0.014) * 1.2;
      tySpring.t = 0;
      rotSpring.t = Math.sin(now * 0.01) * 1.5;
    } else {
      scaleSpring.t = 1;
      squashSpring.t = 1;
      txSpring.t = 0;
      tySpring.t = 0;
      rotSpring.t = 0;
    }

    // 3D-parallax pointer follow: eyes shift further than body + gentle head tilt.
    if (followPointer && hasPointer) {
      txSpring.t = pointerX;
      tySpring.t = pointerY * 0.75;
      rotSpring.t = pointerX * 0.65;
      const dist = Math.hypot(pointerX, pointerY);
      squashSpring.t = 1 + calcSquash(dist) * 0.65;
      gazeXSpring.t = pointerX * 3.4;
      gazeYSpring.t = pointerY * 2.4;
    } else {
      gazeXSpring.t = 0;
      gazeYSpring.t = 0;
    }

    // Sub-step all springs for smooth, frame-rate-independent bounce.
    const eyeInMotion = Math.abs(eyeSpring.x - eyeSpring.t) > 0.001 || Math.abs(eyeSpring.v) > 0.001;
    if (eyeInMotion) {
      stepSpringWithSubsteps(eyeSpring, dtSec);
      eyesDirty = true;
    }
    const gazeInMotion =
      Math.abs(gazeXSpring.x - gazeXSpring.t) > 0.02
      || Math.abs(gazeXSpring.v) > 0.02
      || Math.abs(gazeYSpring.x - gazeYSpring.t) > 0.02
      || Math.abs(gazeYSpring.v) > 0.02;
    if (gazeInMotion) {
      stepSpringWithSubsteps(gazeXSpring, dtSec);
      stepSpringWithSubsteps(gazeYSpring, dtSec);
      eyesDirty = true;
    }

    stepSpringWithSubsteps(scaleSpring, dtSec);
    stepSpringWithSubsteps(squashSpring, dtSec);
    stepSpringWithSubsteps(txSpring, dtSec);
    stepSpringWithSubsteps(tySpring, dtSec);
    stepSpringWithSubsteps(rotSpring, dtSec);

    if (eyesDirty) {
      eyesDirty = false;
      const t = eyeSpring.x;
      const cur = EYES[currentEyeIdx];
      const tgt = EYES[targetEyeIdx];
      let left = lerpPoly(cur[0], tgt[0], t);
      let right = lerpPoly(cur[1], tgt[1], t);

      if (Math.abs(gazeXSpring.x) > 0.05 || Math.abs(gazeYSpring.x) > 0.05) {
        const gx = gazeXSpring.x;
        const gy = gazeYSpring.x;
        left = left.map(([x, y]) => [x + gx, y + gy]);
        right = right.map(([x, y]) => [x + gx, y + gy]);
      }

      if (blinkProgress > 0) {
        const squashY = 1 - blinkProgress * 0.92;
        const applyBlink = (pts: [number, number][]): [number, number][] => {
          if (pts.length === 0) return pts;
          let cy = 0;
          for (const p of pts) cy += p[1];
          cy /= pts.length;
          return pts.map(([x, y]) => [x, cy + (y - cy) * squashY]);
        };
        left = applyBlink(left);
        right = applyBlink(right);
      }
      renderer.renderEyes(left, right);
    }

    if (svgEl) {
      const sx = scaleSpring.x;
      const sy = squashSpring.x;
      const tx = txSpring.x;
      const ty = tySpring.x;
      const rot = rotSpring.x;
      const transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${sx.toFixed(3)}, ${sy.toFixed(3)}) rotate(${rot.toFixed(1)}deg)`;
      if (transform !== lastTransform) {
        svgEl.style.transform = transform;
        lastTransform = transform;
      }
    }

    if (overlayEl) {
      const kind = getOverlayForState(state);
      if (kind !== lastOverlayKind) {
        overlayEl.style.display = kind === 'none' ? 'none' : '';
        overlayEl.style.opacity = kind === 'none' ? '0' : '0.9';
        lastOverlayKind = kind;
      }
    }
  }, cleanupAll);

  controller.start();

  // Initial render
  const initEyes = EYES[currentEyeIdx];
  renderer.renderEyes(initEyes[0], initEyes[1]);

  return {
    setEvent(event: BlobEvent) {
      const prev = machine.state;
      machine.dispatch(event);
      const next = machine.state;
      if (next !== prev) {
        const playlist = EYE_PLAYLIST[next] ?? [STATE_EYE[next] ?? 10];
        eyePlaylistIdx = 0;
        setTargetEye(playlist[0]);
        eyeUntil = performance.now() + rand(...(EYE_HOLD_MS[next] ?? [3600, 6400]));
      }
    },
    setState(state: BlobState) {
      const prev = machine.state;
      (machine as unknown as { _state: BlobState })._state = state;
      if (state !== prev) {
        const playlist = EYE_PLAYLIST[state] ?? [STATE_EYE[state] ?? 10];
        eyePlaylistIdx = 0;
        setTargetEye(playlist[0]);
        eyeUntil = performance.now() + rand(...(EYE_HOLD_MS[state] ?? [3600, 6400]));
      }
    },
    setSize(size: 'small' | 'large') {
      if (size === 'small') container.classList.add('claudian-plus-blob--small');
      else container.classList.remove('claudian-plus-blob--small');
    },
    pause() {
      detachPointerListeners();
      controller.stop();
    },
    resume() {
      if (destroyed) return;
      attachPointerListeners();
      controller.start();
    },
    destroy() {
      cleanupAll();
    },
    measureIdleCpu(ms?: number) {
      return controller.measureIdleCpu(ms);
    },
    getState() {
      return machine.state;
    },
  };
}
