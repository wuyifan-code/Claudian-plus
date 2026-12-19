import type { ProviderReasoningOption } from '../../../core/providers/types';

export interface SignalBarState {
  /** Number of ascending bars rendered (one per lit-capable rung). */
  totalBars: number;
  /** Number of bars currently illuminated (0 when an off/none rung is selected). */
  litCount: number;
  /** Whether the selected rung sits at the maximum lit position. */
  isApex: boolean;
  /** Maps each rendered bar slot (0..totalBars-1) back to its index in `steps`. */
  barStepIndices: number[];
}

export function isUnlitReasoningValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized === 'none' || normalized === 'off';
}

export function getSignalBarState(
  steps: readonly ProviderReasoningOption[],
  index: number,
): SignalBarState {
  if (steps.length === 0) {
    return { totalBars: 0, litCount: 0, isApex: false, barStepIndices: [] };
  }

  const barStepIndices: number[] = [];
  for (let i = 0; i < steps.length; i += 1) {
    if (!isUnlitReasoningValue(steps[i].value)) {
      barStepIndices.push(i);
    }
  }

  if (barStepIndices.length === 0) {
    return {
      totalBars: steps.length,
      litCount: 0,
      isApex: false,
      barStepIndices: steps.map((_, i) => i),
    };
  }

  const clampedIndex = Math.max(0, Math.min(steps.length - 1, index));
  const selected = steps[clampedIndex];
  let litCount = 0;
  if (selected && !isUnlitReasoningValue(selected.value)) {
    for (const stepIndex of barStepIndices) {
      if (stepIndex <= clampedIndex) {
        litCount += 1;
      }
    }
  }

  const isApex = steps.length > 1
    && clampedIndex === steps.length - 1
    && litCount > 0;

  return {
    totalBars: barStepIndices.length,
    litCount,
    isApex,
    barStepIndices,
  };
}

/** Ascending bar height ramp (30%..100%) inside a fixed-height track. */
export function getSignalBarHeightPercent(barIndex: number, totalBars: number): number {
  if (totalBars <= 1) {
    return 100;
  }
  const clamped = Math.max(0, Math.min(totalBars - 1, barIndex));
  return Math.round(30 + (70 * clamped) / (totalBars - 1));
}

export function resolveIndexFromBarClick(
  steps: readonly ProviderReasoningOption[],
  barIndex: number,
  currentIndex: number,
): number {
  const state = getSignalBarState(steps, currentIndex);
  if (state.barStepIndices.length === 0) {
    return -1;
  }

  const clampedBar = Math.max(0, Math.min(state.barStepIndices.length - 1, barIndex));
  const targetIndex = state.barStepIndices[clampedBar];
  const hasUnlitLeading = steps.length > 0 && isUnlitReasoningValue(steps[0].value);
  if (hasUnlitLeading && clampedBar === 0 && currentIndex === targetIndex) {
    return 0;
  }
  return targetIndex;
}

export function resolveIndexFromTrackRatio(
  steps: readonly ProviderReasoningOption[],
  ratio: number,
): number {
  if (steps.length === 0) {
    return -1;
  }
  if (steps.length === 1) {
    return 0;
  }
  const clamped = Math.max(0, Math.min(1, ratio));
  const hasUnlitLeading = isUnlitReasoningValue(steps[0].value);
  if (hasUnlitLeading) {
    return Math.round(clamped * (steps.length - 1));
  }
  return Math.min(steps.length - 1, Math.floor(clamped * steps.length));
}
