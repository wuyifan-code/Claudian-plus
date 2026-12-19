import {
  getReasoningTint,
  normalizeReasoningOptions,
  orderReasoningOptions,
} from '../../../core/providers/reasoning';
import type { ProviderReasoningOption } from '../../../core/providers/types';
import { t } from '../../../i18n/i18n';
import { scheduleAnimationFrame } from '../../../utils/animationFrame';
import {
  getSignalBarHeightPercent,
  getSignalBarState,
  resolveIndexFromBarClick,
  resolveIndexFromTrackRatio,
} from './effortBars';

const DRAG_THRESHOLD_PX = 3;
const DETENT_RATIO = 0.8;
/** Keeps a just-committed rung visible while settings round-trip back into the toolbar. */
const PENDING_ECHO_MS = 12_000;
/** Length of the label crossfade; mirrors --claudian-plus-effort-duration-move. */
const SWAP_DURATION_MS = 200;
const SWAP_FALLBACK_MS = SWAP_DURATION_MS + 16;

export interface EffortSliderSource {
  options: readonly ProviderReasoningOption[];
  value: string;
}

export interface EffortSliderOptions {
  read: () => EffortSliderSource;
  onCommit: (value: string) => void;
}

export interface EffortSlider {
  el: HTMLElement;
  update(): void;
  /** Drops a committed-but-unconfirmed rung so the next paint shows the persisted value. */
  cancelPending(): void;
  focus(): void;
  destroy(): void;
}

function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Detent curve retained as a pure exported math helper for smooth stepped controls. */
export function applyDetent(travel: number, segment: number): number {
  if (segment <= 0) {
    return travel;
  }
  const continuous = travel / segment;
  const index = Math.min(Math.floor(continuous), Math.max(0, Math.ceil(continuous) - 1));
  const t = continuous - index;
  return (index + t - (DETENT_RATIO * Math.sin(2 * Math.PI * t)) / (2 * Math.PI)) * segment;
}

export function createEffortSlider(
  parentEl: HTMLElement,
  options: EffortSliderOptions,
): EffortSlider {
  const root = parentEl.createDiv({ cls: 'claudian-plus-effort' });

  const head = root.createDiv({ cls: 'claudian-plus-effort-head' });
  head.createSpan({ cls: 'claudian-plus-effort-label', text: t('chat.effort.label') });
  const valueWrap = head.createSpan({ cls: 'claudian-plus-effort-value-wrap' });
  const valueEl = valueWrap.createSpan({ cls: 'claudian-plus-effort-value' });
  const previewEl = valueWrap.createSpan({ cls: 'claudian-plus-effort-value-preview' });

  const track = root.createDiv({
    cls: 'claudian-plus-effort-track',
    attr: {
      role: 'slider',
      tabindex: '0',
      'aria-orientation': 'horizontal',
      'aria-label': t('chat.effort.label'),
    },
  });

  const ends = root.createDiv({ cls: 'claudian-plus-effort-ends' });
  ends.createSpan({ cls: 'claudian-plus-effort-end', text: t('chat.effort.faster') });
  ends.createSpan({ cls: 'claudian-plus-effort-end', text: t('chat.effort.stronger') });

  let steps: ProviderReasoningOption[] = [];
  let index = -1;
  let shownLabel = '';
  let swapTimer: number | null = null;
  let barsSignature = '';
  let barSlots: HTMLElement[] = [];
  let barEls: HTMLElement[] = [];
  let pressed = false;
  let dragging = false;
  let pressX = 0;
  let pendingTarget: number | null = null;
  let activePointerId: number | null = null;
  let pendingValue: string | null = null;
  let pendingUntil = 0;

  const ownerDocument = (): Document => track.ownerDocument ?? activeDocument;

  const writeLabels = (base: string, preview: string): void => {
    valueEl.setText(base);
    previewEl.setText(preview);
  };

  const writeSwapProgress = (progress: number, direction: number): void => {
    root.setCssProps({
      '--claudian-plus-effort-swap-progress': progress.toFixed(3),
      '--claudian-plus-effort-swap-rest': (1 - progress).toFixed(3),
      '--claudian-plus-effort-swap-dir': String(direction),
    });
  };

  /** Folds a finished swap in place without animating. */
  const writeAtRest = (label: string): void => {
    shownLabel = label;
    root.setAttribute('data-swap-reset', 'true');
    writeLabels(label, label);
    writeSwapProgress(0, 1);
    void previewEl.offsetWidth;
    root.removeAttribute('data-swap-reset');
  };

  const clearSwapTimer = (): void => {
    if (swapTimer !== null) {
      window.clearTimeout(swapTimer);
      swapTimer = null;
    }
  };

  const animateLabelTo = (label: string, direction: number): void => {
    if (!label || label === shownLabel) {
      return;
    }
    const from = shownLabel;
    shownLabel = label;
    clearSwapTimer();

    if (root.isConnected !== true) {
      writeAtRest(label);
      return;
    }

    root.setAttribute('data-swap-reset', 'true');
    writeLabels(from, label);
    writeSwapProgress(0, direction);
    void previewEl.offsetWidth;
    root.removeAttribute('data-swap-reset');

    scheduleAnimationFrame(() => {
      if (shownLabel !== label) {
        return;
      }
      writeSwapProgress(1, direction);
      swapTimer = window.setTimeout(() => {
        swapTimer = null;
        if (shownLabel === label) {
          writeAtRest(label);
        }
      }, SWAP_FALLBACK_MS);
    }, root.ownerDocument?.defaultView ?? null);
  };

  const renderBars = (): void => {
    const signature = steps.map(step => step.value).join('|');
    if (signature === barsSignature) {
      return;
    }
    barsSignature = signature;
    track.empty();
    barSlots = [];
    barEls = [];

    const state = getSignalBarState(steps, index);
    for (let barIndex = 0; barIndex < state.totalBars; barIndex += 1) {
      const slot = track.createDiv({
        cls: 'claudian-plus-effort-bar-slot',
        attr: { 'data-bar-index': String(barIndex) },
      });
      const stepIdx = state.barStepIndices[barIndex];
      const step = stepIdx !== undefined ? steps[stepIdx] : undefined;
      if (step) {
        slot.setAttribute('title', step.label);
      }
      const bar = slot.createDiv({ cls: 'claudian-plus-effort-bar' });
      bar.setCssProps({
        height: `${getSignalBarHeightPercent(barIndex, state.totalBars)}%`,
      });
      barSlots.push(slot);
      barEls.push(bar);
    }
  };

  const paintState = (target: number = index): void => {
    const step = steps[target];
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', String(Math.max(0, steps.length - 1)));
    track.setAttribute('aria-valuenow', String(Math.max(0, target)));
    if (step) {
      track.setAttribute('aria-valuetext', step.label);
    } else {
      track.removeAttribute('aria-valuetext');
    }

    const barState = getSignalBarState(steps, target);
    root.toggleClass('is-apex', barState.isApex);
    if (barState.isApex) {
      root.setAttribute('data-apex', 'true');
    } else {
      root.removeAttribute('data-apex');
    }

    for (let i = 0; i < barEls.length; i += 1) {
      const isLit = i < barState.litCount;
      barEls[i].toggleClass('is-lit', isLit);
      barEls[i].toggleClass('is-apex', isLit && barState.isApex);
    }

    const empty = steps.length === 0;
    root.toggleClass('is-empty', empty);
    if (empty) {
      root.setAttribute('data-empty', 'true');
    } else {
      root.removeAttribute('data-empty');
    }

    const tint = getReasoningTint(target, steps.length);
    root.setCssProps({
      '--claudian-plus-effort-tint': tint === null ? '' : `${Math.round(tint * 100)}%`,
    });
  };

  const indexFromRatio = (clientX: number): number => {
    const rect = track.getBoundingClientRect?.();
    const width = rect?.width ?? 0;
    if (!Number.isFinite(width) || width <= 0) {
      return index;
    }
    const left = rect?.left ?? 0;
    return resolveIndexFromTrackRatio(steps, (clientX - left) / width);
  };

  const barIndexFromTarget = (target: EventTarget | null): number | null => {
    if (!target) {
      return null;
    }
    for (let i = 0; i < barSlots.length; i += 1) {
      const slot = barSlots[i];
      if (target === slot || target === barEls[i] || slot.contains?.(target as Node)) {
        return i;
      }
    }
    return null;
  };

  const commit = (next: number): void => {
    if (next < 0 || next >= steps.length) {
      return;
    }
    const direction = next > index ? 1 : -1;
    index = next;
    paintState(index);
    animateLabelTo(steps[index].label, direction);
    pendingValue = steps[index].value;
    pendingUntil = Date.now() + PENDING_ECHO_MS;
    options.onCommit(steps[index].value);
  };

  function onDocumentPointerUp(): void {
    handlePointerUp();
  }

  const detachDocumentListener = (): void => {
    ownerDocument().removeEventListener?.('pointerup', onDocumentPointerUp as EventListener, true);
  };

  const handlePointerDown = (event: PointerEvent): void => {
    if (event.button !== undefined && event.button !== 0) {
      return;
    }
    if (steps.length === 0) {
      return;
    }
    event.preventDefault?.();
    event.stopPropagation?.();

    pressed = true;
    dragging = false;
    pressX = event.clientX;
    activePointerId = typeof event.pointerId === 'number' ? event.pointerId : null;
    root.removeAttribute('data-dragging');

    const clickedBar = barIndexFromTarget(event.target);
    pendingTarget = clickedBar !== null
      ? resolveIndexFromBarClick(steps, clickedBar, index)
      : indexFromRatio(event.clientX);
    if (pendingTarget >= 0) {
      paintState(pendingTarget);
    }

    track.setPointerCapture?.(event.pointerId);
    ownerDocument().addEventListener?.('pointerup', onDocumentPointerUp as EventListener, true);
  };

  const handlePointerMove = (event: PointerEvent): void => {
    if (!pressed) {
      return;
    }
    if (!dragging) {
      if (Math.abs(event.clientX - pressX) < DRAG_THRESHOLD_PX) {
        return;
      }
      dragging = true;
      root.setAttribute('data-dragging', 'true');
    }

    const hovered = indexFromRatio(event.clientX);
    if (hovered >= 0 && hovered !== pendingTarget) {
      pendingTarget = hovered;
      animateLabelTo(steps[hovered].label, hovered > index ? 1 : -1);
      paintState(hovered);
    }
  };

  const handlePointerUp = (): void => {
    if (!pressed) {
      return;
    }
    pressed = false;
    detachDocumentListener();
    if (activePointerId !== null) {
      track.releasePointerCapture?.(activePointerId);
      activePointerId = null;
    }
    if (dragging) {
      dragging = false;
      root.removeAttribute('data-dragging');
    }

    const next = pendingTarget ?? index;
    pendingTarget = null;
    if (next >= 0 && next !== index) {
      commit(next);
    } else {
      paintState(index);
    }
  };

  const handlePointerCancel = (): void => {
    if (!pressed) {
      return;
    }
    pressed = false;
    dragging = false;
    pendingTarget = null;
    root.removeAttribute('data-dragging');
    detachDocumentListener();
    paintState(index);
  };

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (steps.length === 0) {
      return;
    }

    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = index + 1;
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = index - 1;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = steps.length - 1;
        break;
      default:
        return;
    }

    event.preventDefault?.();
    event.stopPropagation?.();
    const clamped = clamp(next, 0, steps.length - 1);
    if (clamped !== index) {
      commit(clamped);
    }
  };

  track.addEventListener('pointerdown', handlePointerDown as EventListener);
  track.addEventListener('pointermove', handlePointerMove as EventListener);
  track.addEventListener('pointerup', handlePointerUp as EventListener);
  track.addEventListener('pointercancel', handlePointerCancel as EventListener);
  track.addEventListener('keydown', handleKeyDown as EventListener);

  const update = (): void => {
    const source = options.read();
    steps = normalizeReasoningOptions(orderReasoningOptions(source.options));

    let nextIndex = steps.findIndex(step => step.value === source.value);
    if (nextIndex === -1) {
      nextIndex = steps.length > 0 ? 0 : -1;
    }

    if (pendingValue !== null) {
      const echoed = steps.findIndex(step => step.value === pendingValue);
      if (echoed !== -1 && Date.now() < pendingUntil && source.value !== pendingValue) {
        nextIndex = echoed;
      } else if (source.value === pendingValue || Date.now() >= pendingUntil) {
        pendingValue = null;
      }
    }

    index = nextIndex;
    clearSwapTimer();
    renderBars();
    paintState(index);
    writeAtRest(steps[index]?.label ?? '');
  };

  return {
    el: root,
    update,
    cancelPending(): void {
      if (pendingValue === null) {
        return;
      }
      pendingValue = null;
      update();
    },
    focus(): void {
      track.focus?.();
    },
    destroy(): void {
      clearSwapTimer();
      detachDocumentListener();
      barSlots = [];
      barEls = [];
      track.removeEventListener('pointerdown', handlePointerDown as EventListener);
      track.removeEventListener('pointermove', handlePointerMove as EventListener);
      track.removeEventListener('pointerup', handlePointerUp as EventListener);
      track.removeEventListener('pointercancel', handlePointerCancel as EventListener);
      track.removeEventListener('keydown', handleKeyDown as EventListener);
      root.remove();
    },
  };
}
