import type { OpencodeThinkingOptionsByModel } from '../models';
import type { OpencodeMode } from '../modes';

export function sameModes(left: OpencodeMode[], right: OpencodeMode[]): boolean {
  if (left.length !== right.length) {
    return false;
  }

  return left.every((mode, index) => (
    mode.id === right[index]?.id
    && mode.name === right[index]?.name
    && (mode.description ?? '') === (right[index]?.description ?? '')
  ));
}

export function sameThinkingOptionsByModel(
  left: OpencodeThinkingOptionsByModel,
  right: OpencodeThinkingOptionsByModel,
): boolean {
  const leftEntries = Object.entries(left);
  if (leftEntries.length !== Object.keys(right).length) {
    return false;
  }

  return leftEntries.every(([rawId, leftOptions]) => {
    const rightOptions = right[rawId] ?? [];
    if (leftOptions.length !== rightOptions.length) {
      return false;
    }

    return leftOptions.every((option, index) => (
      option.value === rightOptions[index]?.value
      && option.label === rightOptions[index]?.label
      && (option.description ?? '') === (rightOptions[index]?.description ?? '')
    ));
  });
}
