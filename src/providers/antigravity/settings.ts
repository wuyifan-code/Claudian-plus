import { getProviderConfig, setProviderConfig } from '../../core/providers/providerConfig';
import { getProviderEnvironmentVariables } from '../../core/providers/providerEnvironment';
import type { HostnameCliPaths } from '../../core/types/settings';
import {
  getHostnameKey,
  getLegacyHostnameKey,
  migrateLegacyHostnameKeyedMap,
} from '../../utils/env';
import type { AntigravityFailureCategory, AntigravityLastFailure } from './lastFailure';
import { createAntigravityLastFailure, normalizeAntigravityLastFailure } from './lastFailure';
import {
  type AntigravityDiscoveredModel,
  buildAntigravityBaseModels,
  decodeAntigravityModelSelectionId,
  normalizeAntigravityManualModelId,
  normalizeAntigravityReasoningEffort,
  resolveAntigravityBaseModelRawId,
} from './models';

export interface PersistedAntigravityProviderSettings {
  /**
   * Whether to automatically approve tool calls via `--dangerously-skip-permissions`
   * in headless print mode. Default: true.
   */
  autoApproveTools: boolean;
  /** Hash of CLI path and environment inputs for the cached discovered catalog. */
  catalogFingerprint: string;
  /** Epoch milliseconds when `discoveredModels` was last refreshed. */
  catalogTimestamp: number;
  /** CLI path for the current host; empty means "use CLI resolution". */
  cliPath: string;
  /** Per-host CLI overrides. A host with no entry (or an empty one) resolves. */
  cliPathsByHost: HostnameCliPaths;
  /**
   * Monotonic counter the settings UI bumps to request a diagnostics refresh
   * (CLI resolution, version probe). Persisted so a refresh survives a
   * settings re-render; bumping it never launches the CLI by itself.
   */
  diagnosticsRefreshToken: number;
  /** Models discovered via `agy models` or `agy acp --stdio`. */
  discoveredModels: AntigravityDiscoveredModel[];
  enabled: boolean;
  environmentHash: string;
  /** User-configured environment variables passed to the agy subprocess. */
  environmentVariables: string;
  /**
   * Most recent startup/spawn/init failure, recorded by the runtime and shown
   * read-only in the settings tab. At most one entry: it is overwritten in
   * place, never accumulated, and its detail is pre-redacted and bounded.
   */
  lastFailure: AntigravityLastFailure | null;
  /** Bare model id handed to `agy --model`; empty until the user sets one. */
  manualModelId: string;
  /** User-defined display aliases keyed by base model id. */
  modelAliases: Record<string, string>;
  /** Saved per-model reasoning effort levels keyed by base model id. */
  preferredThinkingByModel: Record<string, string>;
  /** Per-turn print timeout in milliseconds; floors to whole milliseconds. */
  timeoutMs: number;
  /** Base model ids shown in chat selector; `null` shows all catalog models. */
  visibleModels: string[] | null;
}

export type AntigravityProviderSettings = PersistedAntigravityProviderSettings;

/**
 * Per-turn print timeout default. A0 measured 13-16 s of process startup for a
 * trivial one-token reply, so the default leaves generous headroom for real
 * turns while still bounding a hung CLI.
 */
export const ANTIGRAVITY_DEFAULT_TIMEOUT_MS = 120_000;

export const DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS: Readonly<PersistedAntigravityProviderSettings> = Object.freeze({
  autoApproveTools: true,
  catalogFingerprint: '',
  catalogTimestamp: 0,
  cliPath: '',
  cliPathsByHost: {},
  diagnosticsRefreshToken: 0,
  discoveredModels: [],
  enabled: false,
  environmentHash: '',
  environmentVariables: '',
  lastFailure: null,
  manualModelId: '',
  modelAliases: {},
  preferredThinkingByModel: {},
  timeoutMs: ANTIGRAVITY_DEFAULT_TIMEOUT_MS,
  visibleModels: null,
});

export function normalizeAntigravityDiscoveredModels(
  value: unknown,
): AntigravityDiscoveredModel[] {
  if (!Array.isArray(value)) {
    return [];
  }

  const seen = new Set<string>();
  const normalized: AntigravityDiscoveredModel[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== 'object') {
      continue;
    }
    const candidate = entry as Record<string, unknown>;
    const rawId = typeof candidate.rawId === 'string' ? candidate.rawId.trim() : '';
    if (!rawId) {
      continue;
    }
    const key = rawId.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);

    const label = typeof candidate.label === 'string' && candidate.label.trim()
      ? candidate.label.trim()
      : rawId;
    const description = typeof candidate.description === 'string' && candidate.description.trim()
      ? candidate.description.trim()
      : undefined;

    const supportedReasoningEfforts = Array.isArray(candidate.supportedReasoningEfforts)
      ? candidate.supportedReasoningEfforts
        .map(normalizeAntigravityReasoningEffort)
        .filter((level): level is NonNullable<typeof level> => level !== null)
      : undefined;

    const normalizedDefault = normalizeAntigravityReasoningEffort(candidate.defaultReasoningEffort);
    const defaultReasoningEffort = normalizedDefault
      && (!supportedReasoningEfforts || supportedReasoningEfforts.includes(normalizedDefault))
      ? normalizedDefault
      : undefined;

    normalized.push({
      rawId,
      label,
      ...(description ? { description } : {}),
      ...(supportedReasoningEfforts ? { supportedReasoningEfforts } : {}),
      ...(defaultReasoningEffort ? { defaultReasoningEffort } : {}),
    });
  }

  return normalized;
}

export function normalizeAntigravityVisibleModels(
  value: unknown,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): string[] | null {
  if (value === null || value === undefined || !Array.isArray(value)) {
    return null;
  }

  const baseModels = discoveredModels && discoveredModels.length > 0
    ? buildAntigravityBaseModels(discoveredModels)
    : [];
  const baseByLowerId = new Map(baseModels.map(m => [m.baseRawId.toLowerCase(), m.baseRawId]));

  const seen = new Set<string>();
  const result: string[] = [];

  for (const entry of value) {
    if (typeof entry !== 'string') {
      continue;
    }
    const trimmed = entry.trim();
    if (!trimmed) {
      continue;
    }
    const decoded = decodeAntigravityModelSelectionId(trimmed) ?? trimmed;
    const baseId = resolveAntigravityBaseModelRawId(decoded, discoveredModels).trim();
    if (!baseId) {
      continue;
    }
    const lower = baseId.toLowerCase();
    if (baseByLowerId.size > 0 && !baseByLowerId.has(lower)) {
      continue;
    }
    if (seen.has(lower)) {
      continue;
    }
    seen.add(lower);
    result.push(baseByLowerId.get(lower) ?? baseId);
  }

  return result;
}

export function normalizeAntigravityModelAliases(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const normalized: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    const trimmedKey = key.trim();
    if (!trimmedKey || typeof entry !== 'string') {
      continue;
    }
    const trimmedValue = entry.trim();
    if (trimmedValue) {
      normalized[trimmedKey] = trimmedValue;
    }
  }
  return normalized;
}

export function normalizeAntigravityPreferredThinkingByModel(
  value: unknown,
): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const normalized: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value)) {
    const trimmedKey = key.trim();
    const effort = normalizeAntigravityReasoningEffort(entry);
    if (trimmedKey && effort) {
      normalized[trimmedKey] = effort;
    }
  }
  return normalized;
}

function normalizeAntigravityCatalogTimestamp(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.catalogTimestamp;
}

function normalizeAntigravityCatalogFingerprint(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeHostnameCliPaths(value: unknown): HostnameCliPaths {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }

  const result: HostnameCliPaths = {};
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'string' && entry.trim()) {
      result[key] = entry.trim();
    }
  }
  return result;
}

export function normalizeAntigravityTimeoutMs(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return ANTIGRAVITY_DEFAULT_TIMEOUT_MS;
}

export function getAntigravityProviderSettings(
  settings: Record<string, unknown>,
): AntigravityProviderSettings {
  const config = getProviderConfig(settings, 'antigravity');
  const normalizedCliPathsByHost = normalizeHostnameCliPaths(config.cliPathsByHost);
  const cliPathsByHost = Object.keys(normalizedCliPathsByHost).length > 0
    ? migrateLegacyHostnameKeyedMap(
      normalizedCliPathsByHost,
      getHostnameKey(),
      getLegacyHostnameKey(),
    )
    : normalizedCliPathsByHost;

  const discoveredModels = normalizeAntigravityDiscoveredModels(config.discoveredModels);
  return {
    autoApproveTools: config.autoApproveTools === false ? false : true,
    catalogFingerprint: normalizeAntigravityCatalogFingerprint(config.catalogFingerprint),
    catalogTimestamp: normalizeAntigravityCatalogTimestamp(config.catalogTimestamp),
    cliPath: typeof config.cliPath === 'string'
      ? config.cliPath
      : DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.cliPath,
    cliPathsByHost,
    diagnosticsRefreshToken: normalizeAntigravityDiagnosticsRefreshToken(
      config.diagnosticsRefreshToken,
    ),
    discoveredModels,
    enabled: config.enabled === true,
    environmentHash: (config.environmentHash as string | undefined)
      ?? DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.environmentHash,
    environmentVariables: (config.environmentVariables as string | undefined)
      ?? getProviderEnvironmentVariables(settings, 'antigravity')
      ?? DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.environmentVariables,
    lastFailure: normalizeAntigravityLastFailure(config.lastFailure),
    manualModelId: normalizeAntigravityManualModelId(config.manualModelId),
    modelAliases: normalizeAntigravityModelAliases(config.modelAliases),
    preferredThinkingByModel: normalizeAntigravityPreferredThinkingByModel(config.preferredThinkingByModel),
    timeoutMs: normalizeAntigravityTimeoutMs(config.timeoutMs),
    visibleModels: normalizeAntigravityVisibleModels(config.visibleModels, discoveredModels),
  };
}

function normalizeAntigravityDiagnosticsRefreshToken(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.floor(value);
  }
  return DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.diagnosticsRefreshToken;
}

export function updateAntigravityProviderSettings(
  settings: Record<string, unknown>,
  updates: Partial<AntigravityProviderSettings>,
): AntigravityProviderSettings {
  const current = getAntigravityProviderSettings(settings);
  const hostnameKey = getHostnameKey();
  const nextCliPathsByHost = 'cliPathsByHost' in updates
    ? normalizeHostnameCliPaths(updates.cliPathsByHost)
    : { ...current.cliPathsByHost };
  let nextCliPath = 'cliPathsByHost' in updates
    ? (
      typeof updates.cliPath === 'string'
        ? updates.cliPath.trim()
        : DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.cliPath
    )
    : current.cliPath.trim();

  if ('cliPath' in updates && !('cliPathsByHost' in updates)) {
    const trimmedCliPath = typeof updates.cliPath === 'string' ? updates.cliPath.trim() : '';
    if (trimmedCliPath) {
      nextCliPathsByHost[hostnameKey] = trimmedCliPath;
    } else {
      delete nextCliPathsByHost[hostnameKey];
    }
    nextCliPath = DEFAULT_ANTIGRAVITY_PROVIDER_SETTINGS.cliPath;
  }

  const nextDiscoveredModels = 'discoveredModels' in updates
    ? normalizeAntigravityDiscoveredModels(updates.discoveredModels)
    : current.discoveredModels;

  const next: AntigravityProviderSettings = {
    ...current,
    ...updates,
    autoApproveTools: typeof updates.autoApproveTools === 'boolean'
      ? updates.autoApproveTools
      : current.autoApproveTools,
    catalogFingerprint: 'catalogFingerprint' in updates
      ? normalizeAntigravityCatalogFingerprint(updates.catalogFingerprint)
      : current.catalogFingerprint,
    catalogTimestamp: 'catalogTimestamp' in updates
      ? normalizeAntigravityCatalogTimestamp(updates.catalogTimestamp)
      : current.catalogTimestamp,
    cliPath: nextCliPath,
    cliPathsByHost: nextCliPathsByHost,
    diagnosticsRefreshToken: normalizeAntigravityDiagnosticsRefreshToken(
      updates.diagnosticsRefreshToken ?? current.diagnosticsRefreshToken,
    ),
    discoveredModels: nextDiscoveredModels,
    enabled: (updates.enabled ?? current.enabled) === true,
    environmentVariables: typeof updates.environmentVariables === 'string'
      ? updates.environmentVariables
      : current.environmentVariables,
    // `null` is an explicit clear, so the current value is only reused when the
    // update does not mention the field at all.
    lastFailure: 'lastFailure' in updates
      ? normalizeAntigravityLastFailure(updates.lastFailure)
      : current.lastFailure,
    manualModelId: normalizeAntigravityManualModelId(
      updates.manualModelId ?? current.manualModelId,
    ),
    modelAliases: 'modelAliases' in updates
      ? normalizeAntigravityModelAliases(updates.modelAliases)
      : current.modelAliases,
    preferredThinkingByModel: 'preferredThinkingByModel' in updates
      ? normalizeAntigravityPreferredThinkingByModel(updates.preferredThinkingByModel)
      : current.preferredThinkingByModel,
    timeoutMs: normalizeAntigravityTimeoutMs(updates.timeoutMs ?? current.timeoutMs),
    visibleModels: 'visibleModels' in updates
      ? normalizeAntigravityVisibleModels(updates.visibleModels, nextDiscoveredModels)
      : normalizeAntigravityVisibleModels(current.visibleModels, nextDiscoveredModels),
  };

  // The provider config bag is provider-owned and rewritten whole; other
  // providers' configs and unrelated top-level settings are never touched.
  setProviderConfig(settings, 'antigravity', {
    autoApproveTools: next.autoApproveTools,
    catalogFingerprint: next.catalogFingerprint,
    catalogTimestamp: next.catalogTimestamp,
    cliPath: next.cliPath,
    cliPathsByHost: next.cliPathsByHost,
    diagnosticsRefreshToken: next.diagnosticsRefreshToken,
    discoveredModels: next.discoveredModels,
    enabled: next.enabled,
    environmentHash: next.environmentHash,
    environmentVariables: next.environmentVariables,
    lastFailure: next.lastFailure,
    manualModelId: next.manualModelId,
    modelAliases: next.modelAliases,
    preferredThinkingByModel: next.preferredThinkingByModel,
    timeoutMs: next.timeoutMs,
    visibleModels: next.visibleModels,
  });

  return next;
}

/**
 * Persists the most recent failure, replacing any earlier entry.
 *
 * Called by the runtime when a turn cannot start. It is the only write path for
 * `lastFailure`, so the redaction and bounding applied by
 * `createAntigravityLastFailure` cannot be bypassed.
 */
export function recordAntigravityLastFailure(
  settings: Record<string, unknown>,
  category: AntigravityFailureCategory,
  detail?: string,
): AntigravityLastFailure {
  const failure = createAntigravityLastFailure(category, detail === undefined ? {} : { detail });
  updateAntigravityProviderSettings(settings, { lastFailure: failure });
  return failure;
}

/**
 * Diagnostics-refresh hook for the settings UI: bumps the persisted token so
 * observers re-run CLI diagnostics (resolution, version, last failure). This
 * is bookkeeping only — it never spawns the CLI or issues a model request.
 */
export function requestAntigravityDiagnosticsRefresh(
  settings: Record<string, unknown>,
): number {
  const nextToken = getAntigravityProviderSettings(settings).diagnosticsRefreshToken + 1;
  updateAntigravityProviderSettings(settings, { diagnosticsRefreshToken: nextToken });
  return nextToken;
}
