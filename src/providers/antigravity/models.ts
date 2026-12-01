import {
  decodeProviderModelSelectionId,
  encodeProviderModelSelectionId,
} from '../../core/providers/modelSelection';
import { ANTIGRAVITY_PROVIDER_ID } from './runtime/AntigravityLaunchSpec';

export { ANTIGRAVITY_PROVIDER_ID };
export const ANTIGRAVITY_MODEL_PREFIX = 'antigravity/';

export const ANTIGRAVITY_REASONING_EFFORT_ORDER = [
  'none',
  'off',
  'minimal',
  'light',
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'ultra',
] as const;

export type AntigravityReasoningEffort = (typeof ANTIGRAVITY_REASONING_EFFORT_ORDER)[number];

export interface AntigravityReasoningEffortSupport {
  reason: string;
  supported: true;
  levels: readonly AntigravityReasoningEffort[];
}

export interface AntigravityModelDiscoverySupport {
  available: true;
  reason: string;
}

/**
 * Reasoning-effort control status for Antigravity.
 *
 * Verified against `agy 1.5.10`: `--effort` accepts `low|medium|high|xhigh|max`,
 * ACP `session/new` returns per-model `thought_level` config options, and
 * `agy models` exposes per-effort variants (e.g. `-low`, `-medium`, `-high`, `-xhigh`).
 */
export const ANTIGRAVITY_REASONING_EFFORT_SUPPORT: Readonly<AntigravityReasoningEffortSupport> = Object.freeze({
  supported: true,
  levels: ANTIGRAVITY_REASONING_EFFORT_ORDER,
  reason: 'Verified against agy 1.5.10 (`--effort`, ACP `thought_level`, and variant slugs in `agy models`).',
});

/**
 * Model-discovery status for Antigravity.
 *
 * Verified against `agy 1.5.10`: `agy models` outputs tab-separated
 * `<rawId>\t<label>` rows and `agy acp --stdio` returns structured `models` +
 * `thought_level` metadata as fallback.
 */
export const ANTIGRAVITY_MODEL_DISCOVERY_SUPPORT: Readonly<AntigravityModelDiscoverySupport> = Object.freeze({
  available: true,
  reason: 'Verified against agy 1.5.10 (`agy models` tab-separated output with `agy acp` structured fallback).',
});

/**
 * Namespaces a runtime model id into the provider selection encoding so
 * Antigravity's Gemini models cannot collide with another provider's Gemini
 * models. Idempotent; empty input stays empty.
 */
export function encodeAntigravityModelSelectionId(modelId: string): string {
  const encoded = encodeProviderModelSelectionId(ANTIGRAVITY_PROVIDER_ID, modelId);
  if (!encoded || encoded.startsWith(ANTIGRAVITY_MODEL_PREFIX)) {
    return encoded;
  }

  // The core prefix map is filled in when the provider module registers; keep
  // the namespace guarantee local so saved selections are correct either way.
  return `${ANTIGRAVITY_MODEL_PREFIX}${encoded}`;
}

/**
 * Returns the runtime model id carried by an Antigravity selection, or null
 * when the value belongs to no provider or to another provider's namespace.
 */
export function decodeAntigravityModelSelectionId(value: string): string | null {
  const decoded = decodeProviderModelSelectionId(value);
  if (decoded) {
    return decoded.providerId === ANTIGRAVITY_PROVIDER_ID ? decoded.modelId : null;
  }

  // Fallback for selections saved before the prefix is registered in the core
  // selection map; matches what the core decode returns once it is.
  const trimmed = value.trim();
  if (!trimmed.startsWith(ANTIGRAVITY_MODEL_PREFIX)) {
    return null;
  }

  const modelId = trimmed.slice(ANTIGRAVITY_MODEL_PREFIX.length).trim();
  return modelId || null;
}

/**
 * Default runtime model ID used when none is specified.
 */
export const DEFAULT_ANTIGRAVITY_MODEL_ID = 'gemini-4-argon-medium';

export interface AntigravityDiscoveredModel {
  rawId: string;
  label: string;
  description?: string;
  supportedReasoningEfforts?: readonly AntigravityReasoningEffort[];
  defaultReasoningEffort?: AntigravityReasoningEffort;
}

export interface AntigravityModelDefinition extends AntigravityDiscoveredModel {
  description: string;
  isDefault?: boolean;
}

export interface AntigravityBaseModel {
  baseRawId: string;
  encodedBaseId: string;
  label: string;
  description: string;
  supportedReasoningEfforts: readonly AntigravityReasoningEffort[];
  defaultReasoningEffort: string;
  variantRawIds: Readonly<Record<string, string>>;
}

/**
 * Shipped verified default models for Antigravity (`agy` CLI 1.5.10).
 */
export const DEFAULT_ANTIGRAVITY_MODELS: readonly AntigravityModelDefinition[] = Object.freeze([
  {
    rawId: 'gemini-4-argon-medium',
    label: 'Gemini 4 Argon (Medium)',
    description: 'Balanced speed and reasoning depth',
    isDefault: true,
  },
  {
    rawId: 'gemini-4-argon-high',
    label: 'Gemini 4 Argon (High)',
    description: 'Deeper reasoning depth on Gemini 4 Argon',
  },
  {
    rawId: 'gemini-4-argon-low',
    label: 'Gemini 4 Argon (Low)',
    description: 'Fast responses with light reasoning on Gemini 4 Argon',
  },
  {
    rawId: 'gemini-4-hydrogen-medium',
    label: 'Gemini 4 Hydrogen (Medium)',
    description: 'Flagship reasoning model (medium effort)',
  },
  {
    rawId: 'gemini-4-hydrogen-high',
    label: 'Gemini 4 Hydrogen (High)',
    description: 'Flagship reasoning model (high effort)',
  },
  {
    rawId: 'gemini-4-hydrogen-xhigh',
    label: 'Gemini 4 Hydrogen (XHigh)',
    description: 'Maximum reasoning depth on Gemini 4 Hydrogen',
  },
  {
    rawId: 'gemini-4-hydrogen-low',
    label: 'Gemini 4 Hydrogen (Low)',
    description: 'Fast responses on Gemini 4 Hydrogen',
  },
  {
    rawId: 'gemini-pro-orchestrator-g1-pro',
    label: 'Orchestrator (Argon)',
    description: 'Orchestrator model hosted in Antigravity',
  },
  {
    rawId: 'gemini-3.8-flash-medium',
    label: 'Gemini 3.8 Flash (Medium)',
    description: 'Balanced speed and reasoning depth for everyday tasks',
  },
  {
    rawId: 'gemini-3.8-flash-high',
    label: 'Gemini 3.8 Flash (High)',
    description: 'Fast, high-capability model with deep reasoning',
  },
  {
    rawId: 'gemini-3.8-flash-low',
    label: 'Gemini 3.8 Flash (Low)',
    description: 'Fast responses with lighter reasoning',
  },
  {
    rawId: 'claude-opus-5-5-medium',
    label: 'Claude Opus 5.5 (Medium)',
    description: 'Claude Opus 5.5 hosted in Antigravity (medium)',
  },
  {
    rawId: 'claude-opus-5-5-high',
    label: 'Claude Opus 5.5 (High)',
    description: 'Claude Opus 5.5 hosted in Antigravity (high)',
  },
  {
    rawId: 'claude-opus-5-5-low',
    label: 'Claude Opus 5.5 (Low)',
    description: 'Claude Opus 5.5 hosted in Antigravity (low)',
  },
  {
    rawId: 'claude-sonnet-5-5-medium',
    label: 'Claude Sonnet 5.5 (Medium)',
    description: 'Claude Sonnet 5.5 hosted in Antigravity (medium)',
  },
  {
    rawId: 'claude-sonnet-5-5-high',
    label: 'Claude Sonnet 5.5 (High)',
    description: 'Claude Sonnet 5.5 hosted in Antigravity (high)',
  },
  {
    rawId: 'claude-sonnet-5-5-low',
    label: 'Claude Sonnet 5.5 (Low)',
    description: 'Claude Sonnet 5.5 hosted in Antigravity (low)',
  },
  {
    rawId: 'gpt-oss-120b-medium',
    label: 'GPT-OSS 120B (Medium)',
    description: 'Open source 120B model hosted in Antigravity',
  },
]);

const EFFORT_ORDER_INDEX = new Map<string, number>(
  ANTIGRAVITY_REASONING_EFFORT_ORDER.map((level, index) => [level, index]),
);
const EFFORT_SUFFIX_PATTERN = /^(.+)-(none|off|minimal|light|low|medium|high|xhigh|max|ultra)$/i;
const CLI_MODEL_SLUG_PATTERN = /^[a-z0-9][a-z0-9._:/-]*$/i;
const DISPLAY_LABEL_PATTERN = /^[a-z0-9 ._-]+\([a-z0-9 ._-]+\)$/i;
const NOISE_LINE_PATTERN = /^(?:fetching\b|available models\b|error:|warning:|usage:|no models\b|[─│┌┐└┘├┤┬┴┼╭╮╰╯═║])/i;

export function normalizeAntigravityReasoningEffort(value: unknown): AntigravityReasoningEffort | null {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toLowerCase();
  if (!normalized) {
    return null;
  }
  const mapped = normalized === 'extra' || normalized === 'x-high' ? 'xhigh' : normalized;
  return EFFORT_ORDER_INDEX.has(mapped)
    ? (mapped as AntigravityReasoningEffort)
    : null;
}

export function extractAntigravityModelEffort(rawId: string): {
  baseRawId: string;
  effort: AntigravityReasoningEffort | null;
} {
  const trimmed = rawId.trim();
  const match = trimmed.match(EFFORT_SUFFIX_PATTERN);
  if (!match) {
    return { baseRawId: trimmed, effort: null };
  }
  const effort = normalizeAntigravityReasoningEffort(match[2]);
  if (!effort || !match[1].trim()) {
    return { baseRawId: trimmed, effort: null };
  }
  return { baseRawId: match[1].trim(), effort };
}

function stripEffortSuffixFromLabel(label: string, effort: AntigravityReasoningEffort | null): string {
  const trimmed = label.trim();
  if (!trimmed || !effort) {
    return trimmed;
  }
  const suffixRegex = new RegExp(`\\s*\\((?:${effort}|extra)\\)\\s*$`, 'i');
  return trimmed.replace(suffixRegex, '').trim() || trimmed;
}

function compareEffortLevels(left: AntigravityReasoningEffort, right: AntigravityReasoningEffort): number {
  return (EFFORT_ORDER_INDEX.get(left) ?? Number.MAX_SAFE_INTEGER)
    - (EFFORT_ORDER_INDEX.get(right) ?? Number.MAX_SAFE_INTEGER);
}

function pickDefaultEffort(levels: readonly AntigravityReasoningEffort[]): string {
  if (levels.length === 0) {
    return '';
  }
  for (const preferred of ['medium', 'high', 'low'] as const) {
    if (levels.includes(preferred)) {
      return preferred;
    }
  }
  return levels[0];
}

/**
 * Parses `agy models` stdout (`<rawId>\t<label>` lines), filtering status
 * preamble and box-drawing TUI output so bad stdout triggers ACP fallback.
 */
export function parseAntigravityCliModelsOutput(stdout: string): AntigravityDiscoveredModel[] {
  if (!stdout || !stdout.trim()) {
    return [];
  }

  const seen = new Set<string>();
  const models: AntigravityDiscoveredModel[] = [];

  for (const rawLine of stdout.split(/\r?\n/)) {
    const trimmedLine = rawLine.trim();
    if (!trimmedLine || NOISE_LINE_PATTERN.test(trimmedLine)) {
      continue;
    }

    let rawId: string;
    let label: string;
    if (rawLine.includes('\t')) {
      const [idPart, ...labelParts] = rawLine.split('\t');
      rawId = idPart.trim();
      label = labelParts.join('\t').trim();
    } else {
      const spaceMatch = trimmedLine.match(/^([a-z0-9][a-z0-9._:/-]+)\s{2,}(.+)$/i);
      if (!spaceMatch) {
        continue;
      }
      rawId = spaceMatch[1].trim();
      label = spaceMatch[2].trim();
    }

    if (!CLI_MODEL_SLUG_PATTERN.test(rawId) || !rawId.includes('-')) {
      continue;
    }

    const dedupeKey = rawId.toLowerCase();
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    models.push({
      rawId,
      label: label || rawId,
    });
  }

  return models;
}

const baseModelsCache = new WeakMap<readonly AntigravityDiscoveredModel[], AntigravityBaseModel[]>();

/**
 * Folds flat effort-suffixed model variants (`-low`, `-medium`, `-high`, `-xhigh`, etc.)
 * into base models whenever >=2 effort variants share the same base slug. Singletons
 * (e.g. `gpt-oss-120b-medium`) and non-effort models remain unsplit with an empty ladder.
 */
export function buildAntigravityBaseModels(
  rawModels?: readonly AntigravityDiscoveredModel[],
): AntigravityBaseModel[] {
  const source: readonly AntigravityDiscoveredModel[] = rawModels && rawModels.length > 0
    ? rawModels
    : DEFAULT_ANTIGRAVITY_MODELS;

  const cached = baseModelsCache.get(source);
  if (cached) {
    return cached;
  }

  const variantCountByBase = new Map<string, number>();
  for (const entry of source) {
    if (entry.supportedReasoningEfforts && entry.supportedReasoningEfforts.length > 0) {
      continue;
    }
    const { baseRawId, effort } = extractAntigravityModelEffort(entry.rawId);
    if (!effort) {
      continue;
    }
    const key = baseRawId.toLowerCase();
    variantCountByBase.set(key, (variantCountByBase.get(key) ?? 0) + 1);
  }

  const orderedKeys: string[] = [];
  const entriesByKey = new Map<string, {
    baseRawId: string;
    label: string;
    description: string;
    efforts: Set<AntigravityReasoningEffort>;
    defaultEffort?: AntigravityReasoningEffort;
    variantRawIds: Record<string, string>;
  }>();

  for (const entry of source) {
    const trimmedRawId = entry.rawId.trim();
    if (!trimmedRawId) {
      continue;
    }

    const explicitEfforts = entry.supportedReasoningEfforts
      ?.map(normalizeAntigravityReasoningEffort)
      .filter((level): level is AntigravityReasoningEffort => level !== null) ?? [];

    if (explicitEfforts.length > 0) {
      const key = `explicit:${trimmedRawId.toLowerCase()}`;
      if (!entriesByKey.has(key)) {
        orderedKeys.push(key);
        entriesByKey.set(key, {
          baseRawId: trimmedRawId,
          label: entry.label.trim() || trimmedRawId,
          description: entry.description?.trim() ?? '',
          efforts: new Set(explicitEfforts),
          defaultEffort: normalizeAntigravityReasoningEffort(entry.defaultReasoningEffort) ?? undefined,
          variantRawIds: {},
        });
      }
      continue;
    }

    const { baseRawId, effort } = extractAntigravityModelEffort(trimmedRawId);
    const shouldFold = effort !== null && (variantCountByBase.get(baseRawId.toLowerCase()) ?? 0) >= 2;
    const effectiveBaseRawId = shouldFold ? baseRawId : trimmedRawId;
    const key = `base:${effectiveBaseRawId.toLowerCase()}`;

    let group = entriesByKey.get(key);
    if (!group) {
      orderedKeys.push(key);
      group = {
        baseRawId: effectiveBaseRawId,
        label: shouldFold
          ? stripEffortSuffixFromLabel(entry.label || effectiveBaseRawId, effort)
          : (entry.label.trim() || effectiveBaseRawId),
        description: entry.description?.trim() ?? '',
        efforts: new Set<AntigravityReasoningEffort>(),
        variantRawIds: {},
      };
      entriesByKey.set(key, group);
    } else if (!group.description && entry.description?.trim()) {
      group.description = entry.description.trim();
    }

    if (shouldFold && effort) {
      group.efforts.add(effort);
      if (!group.variantRawIds[effort]) {
        group.variantRawIds[effort] = trimmedRawId;
      }
    }
  }

  const baseModels = orderedKeys.map((key) => {
    const group = entriesByKey.get(key)!;
    const supportedReasoningEfforts = Array.from(group.efforts).sort(compareEffortLevels);
    const defaultReasoningEffort = group.defaultEffort && supportedReasoningEfforts.includes(group.defaultEffort)
      ? group.defaultEffort
      : pickDefaultEffort(supportedReasoningEfforts);

    return {
      baseRawId: group.baseRawId,
      encodedBaseId: encodeAntigravityModelSelectionId(group.baseRawId),
      label: group.label,
      description: group.description,
      supportedReasoningEfforts,
      defaultReasoningEffort,
      variantRawIds: group.variantRawIds,
    };
  });
  baseModelsCache.set(source, baseModels);
  return baseModels;
}

function findMatchingCatalogEntry(
  needle: string,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): AntigravityDiscoveredModel | undefined {
  const lower = needle.toLowerCase();
  const candidates: readonly AntigravityDiscoveredModel[] = [
    ...(discoveredModels ?? []),
    ...DEFAULT_ANTIGRAVITY_MODELS,
  ];
  return candidates.find(
    m => m.rawId.toLowerCase() === lower || m.label.toLowerCase() === lower,
  );
}

/**
 * Checks whether a model identifier or name looks like an Antigravity model.
 */
export function looksLikeAntigravityModel(
  modelId: string,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): boolean {
  const normalized = modelId.trim().toLowerCase();
  if (!normalized) {
    return false;
  }
  if (normalized.startsWith('gemini-') || normalized.startsWith(ANTIGRAVITY_MODEL_PREFIX)) {
    return true;
  }
  if (findMatchingCatalogEntry(normalized, discoveredModels)) {
    return true;
  }
  return buildAntigravityBaseModels(discoveredModels).some(
    m => m.baseRawId.toLowerCase() === normalized || m.label.toLowerCase() === normalized,
  );
}

export function isAntigravityModelSelectionId(value: string): boolean {
  return decodeAntigravityModelSelectionId(value) !== null;
}

export function toAntigravityRuntimeModelId(
  value: string,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): string {
  const decoded = decodeAntigravityModelSelectionId(value);
  if (decoded) {
    const matched = findMatchingCatalogEntry(decoded, discoveredModels);
    if (matched) {
      return matched.rawId;
    }
    const baseMatch = buildAntigravityBaseModels(discoveredModels).find(
      m => m.baseRawId.toLowerCase() === decoded.toLowerCase()
        || m.label.toLowerCase() === decoded.toLowerCase(),
    );
    return baseMatch ? baseMatch.baseRawId : decoded;
  }

  const trimmed = value.trim();
  const otherDecoded = decodeProviderModelSelectionId(trimmed);
  if (otherDecoded && otherDecoded.providerId !== ANTIGRAVITY_PROVIDER_ID) {
    return trimmed;
  }

  const matched = findMatchingCatalogEntry(trimmed, discoveredModels);
  if (matched) {
    return matched.rawId;
  }

  const baseMatch = buildAntigravityBaseModels(discoveredModels).find(
    m => m.baseRawId.toLowerCase() === trimmed.toLowerCase()
      || m.label.toLowerCase() === trimmed.toLowerCase(),
  );
  if (baseMatch) {
    return baseMatch.baseRawId;
  }

  if (DISPLAY_LABEL_PATTERN.test(trimmed)) {
    return trimmed.toLowerCase().replace(/[()]/g, '').trim().replace(/\s+/g, '-');
  }

  return trimmed;
}

export function findAntigravityBaseModel(
  selectionOrRawId: string | null | undefined,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): AntigravityBaseModel | null {
  if (!selectionOrRawId || !selectionOrRawId.trim()) {
    return null;
  }
  const runtimeId = toAntigravityRuntimeModelId(selectionOrRawId, discoveredModels);
  const lower = runtimeId.toLowerCase();
  if (!lower) {
    return null;
  }

  const matchInGroups = (groups: readonly AntigravityBaseModel[]): AntigravityBaseModel | null => (
    groups.find((group) => (
      group.baseRawId.toLowerCase() === lower
      || group.label.toLowerCase() === lower
      || Object.values(group.variantRawIds).some(variantId => variantId.toLowerCase() === lower)
    )) ?? null
  );

  const primary = matchInGroups(buildAntigravityBaseModels(discoveredModels));
  if (primary) {
    return primary;
  }
  if (discoveredModels && discoveredModels.length > 0) {
    return matchInGroups(buildAntigravityBaseModels(DEFAULT_ANTIGRAVITY_MODELS));
  }
  return null;
}

export function resolveAntigravityBaseModelRawId(
  selectionOrRawId: string,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): string {
  const baseModel = findAntigravityBaseModel(selectionOrRawId, discoveredModels);
  if (baseModel) {
    return baseModel.baseRawId;
  }
  return toAntigravityRuntimeModelId(selectionOrRawId, discoveredModels);
}

/**
 * Translates UI base model + slider effort selection into exact CLI `--model`
 * and optional `--effort` flags.
 *
 * When a base model backs discrete CLI variant slugs (`gemini-4-hydrogen-xhigh`),
 * `--model <variant>` is emitted so all CLI versions route identically. When an
 * ACP-discovered or bare model exposes effort levels without variant slugs,
 * `--model <base> --effort <level>` is emitted instead.
 */
export function resolveAntigravityRuntimeLaunchSelection(
  selectionOrRawId: string | null | undefined,
  requestedEffort: string | null | undefined,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): { model: string | null; effort: AntigravityReasoningEffort | null } {
  if (!selectionOrRawId || !selectionOrRawId.trim()) {
    return { model: null, effort: null };
  }

  const runtimeId = toAntigravityRuntimeModelId(selectionOrRawId.trim(), discoveredModels);
  if (!runtimeId) {
    return { model: null, effort: null };
  }

  const baseModel = findAntigravityBaseModel(runtimeId, discoveredModels);
  if (!baseModel) {
    return { model: runtimeId, effort: null };
  }

  if (baseModel.supportedReasoningEfforts.length === 0) {
    return { model: baseModel.baseRawId, effort: null };
  }

  const requested = normalizeAntigravityReasoningEffort(requestedEffort);
  const inlineEffortEntry = Object.entries(baseModel.variantRawIds).find(
    ([, variantId]) => variantId.toLowerCase() === runtimeId.toLowerCase(),
  );
  const inlineEffort = inlineEffortEntry
    ? normalizeAntigravityReasoningEffort(inlineEffortEntry[0])
    : null;

  const chosenEffort = (requested && baseModel.supportedReasoningEfforts.includes(requested))
    ? requested
    : (inlineEffort && baseModel.supportedReasoningEfforts.includes(inlineEffort))
      ? inlineEffort
      : normalizeAntigravityReasoningEffort(baseModel.defaultReasoningEffort);

  if (!chosenEffort) {
    return { model: baseModel.baseRawId, effort: null };
  }

  const variantSlug = baseModel.variantRawIds[chosenEffort];
  if (variantSlug) {
    return { model: variantSlug, effort: null };
  }

  return { model: baseModel.baseRawId, effort: chosenEffort };
}

export function normalizeAntigravityManualModelId(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Conservative window for a model whose family is unknown. */
export const ANTIGRAVITY_DEFAULT_CONTEXT_WINDOW = 200_000;

/** Window for the Gemini families agy serves. */
export const ANTIGRAVITY_GEMINI_CONTEXT_WINDOW = 1_000_000;

/**
 * Context window a model actually runs with inside Antigravity.
 *
 * `agy` reports token counts but no window, so the denominator has to come from
 * here. Its catalog mixes families with different limits: the Gemini models run
 * with 1M, while the Claude-hosted and GPT-OSS entries keep the smaller window.
 * An unrecognized id keeps the conservative default rather than inheriting 1M.
 *
 * The model is resolved through `toAntigravityRuntimeModelId` first, so a
 * selection id (`antigravity/gemini-…`), a label, or the bare runtime id all
 * land on the same family.
 */
export function getAntigravityModelContextWindow(model: string | null | undefined): number {
  if (!model || !model.trim()) {
    return ANTIGRAVITY_DEFAULT_CONTEXT_WINDOW;
  }
  const runtimeModelId = toAntigravityRuntimeModelId(model).toLowerCase();
  if (!runtimeModelId) {
    return ANTIGRAVITY_DEFAULT_CONTEXT_WINDOW;
  }
  if (runtimeModelId.startsWith('gemini-')) {
    return ANTIGRAVITY_GEMINI_CONTEXT_WINDOW;
  }
  return ANTIGRAVITY_DEFAULT_CONTEXT_WINDOW;
}

function isValidAntigravityContextLimit(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * Resolves a user-pinned context window for an Antigravity model.
 *
 * The pin is written by the chat toolbar under the model id it holds (the
 * encoded selection id), while a usage chunk reports the bare runtime id that
 * `agy` sent. Both spellings, and the human label, therefore have to resolve to
 * the same pin; a bare map lookup silently dropped the user's choice on the
 * streaming path.
 */
export function resolveAntigravityContextLimit(
  model: string | null | undefined,
  customLimits: Record<string, number> | undefined,
): number | null {
  if (!customLimits) {
    return null;
  }
  const trimmed = (model ?? '').trim();
  if (trimmed) {
    const exact = customLimits[trimmed];
    if (isValidAntigravityContextLimit(exact)) {
      return exact;
    }
  }

  const wanted = trimmed ? toAntigravityRuntimeModelId(trimmed) : '';
  if (!wanted) {
    return null;
  }

  const matches = Object.entries(customLimits).filter(([key, limit]) => (
    isValidAntigravityContextLimit(limit)
    && toAntigravityRuntimeModelId(key) === wanted
  ));
  if (matches.length === 1) {
    return matches[0][1];
  }

  const wantedBase = resolveAntigravityBaseModelRawId(wanted).toLowerCase();
  if (!wantedBase) {
    return null;
  }

  const baseMatches = Object.entries(customLimits).filter(([key, limit]) => (
    isValidAntigravityContextLimit(limit)
    && resolveAntigravityBaseModelRawId(key).toLowerCase() === wantedBase
  ));

  // Ambiguity means the map cannot say which limit was meant; let the family
  // default decide instead of picking one arbitrarily.
  return baseMatches.length === 1 ? baseMatches[0][1] : null;
}

