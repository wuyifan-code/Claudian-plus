import type { UsageInfo } from '../../../core/types';
import { asRecordOrEmpty, readFiniteNumber } from '../../../utils/guards';

export function buildPiUsageInfo(
  response: unknown,
  model: string | null,
  fallbackContextWindow = 200_000,
): UsageInfo | null {
  const stats = asRecordOrEmpty(response);
  const contextUsage = asRecordOrEmpty(stats.contextUsage ?? stats.context_usage ?? stats);
  const providerContextWindow = readFiniteNumber(contextUsage.contextWindow)
    ?? readFiniteNumber(contextUsage.context_window)
    ?? readFiniteNumber(contextUsage.window);
  const contextWindow = providerContextWindow ?? fallbackContextWindow;
  const contextTokens = readFiniteNumber(contextUsage.contextTokens)
    ?? readFiniteNumber(contextUsage.context_tokens)
    ?? readFiniteNumber(contextUsage.tokens)
    ?? readFiniteNumber(contextUsage.used)
    ?? 0;
  const inputTokens = readFiniteNumber(contextUsage.inputTokens)
    ?? readFiniteNumber(contextUsage.input_tokens)
    ?? contextTokens;

  if (contextTokens === 0 && inputTokens === 0) {
    return null;
  }

  return {
    cacheCreationInputTokens: readFiniteNumber(contextUsage.cacheCreationInputTokens)
      ?? readFiniteNumber(contextUsage.cache_creation_input_tokens)
      ?? 0,
    cacheReadInputTokens: readFiniteNumber(contextUsage.cacheReadInputTokens)
      ?? readFiniteNumber(contextUsage.cache_read_input_tokens)
      ?? 0,
    contextTokens,
    contextWindow,
    contextWindowIsAuthoritative: providerContextWindow !== null,
    inputTokens,
    ...(model ? { model } : {}),
    percentage: normalizePiUsagePercentage(
      readFiniteNumber(contextUsage.percentage),
      contextTokens,
      contextWindow,
    ),
  };
}

function normalizePiUsagePercentage(
  providerPercentage: number | null,
  contextTokens: number,
  contextWindow: number,
): number {
  const rawPercentage = providerPercentage
    ?? (contextWindow > 0 ? (contextTokens / contextWindow) * 100 : 0);
  const wholePercentage = providerPercentage !== null && rawPercentage >= 0 && rawPercentage <= 1
    ? rawPercentage * 100
    : rawPercentage;

  return Math.min(100, Math.max(0, Math.round(wholePercentage)));
}