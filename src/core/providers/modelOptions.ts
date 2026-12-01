import type { ProviderUIOption } from './types';

export function parseConfiguredCustomModelIds(value: string): string[] {
  const modelIds: string[] = [];
  const seen = new Set<string>();

  for (const line of value.split(/\r?\n/)) {
    const modelId = line.trim();
    if (!modelId || seen.has(modelId)) {
      continue;
    }

    seen.add(modelId);
    modelIds.push(modelId);
  }

  return modelIds;
}

export function pushUniqueProviderOption(
  options: ProviderUIOption[],
  seenValues: Set<string>,
  option: ProviderUIOption,
): void {
  if (seenValues.has(option.value)) {
    return;
  }

  seenValues.add(option.value);
  options.push(option);
}
