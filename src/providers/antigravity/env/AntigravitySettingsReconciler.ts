import { createProviderSettingsReconciler } from '../../../core/providers/settingsReconciler';
import {
  type AntigravityDiscoveredModel,
  decodeAntigravityModelSelectionId,
  encodeAntigravityModelSelectionId,
  extractAntigravityModelEffort,
  findAntigravityBaseModel,
  isAntigravityModelSelectionId,
  resolveAntigravityBaseModelRawId,
} from '../models';
import {
  getAntigravityProviderSettings,
  updateAntigravityProviderSettings,
} from '../settings';

/**
 * No Antigravity environment variable is verified to redirect agy state,
 * credentials, or session data. The hash stays constant and environment
 * reconciliation never invalidates sessions on its own.
 */
const ANTIGRAVITY_ENV_HASH_KEYS: readonly string[] = [];

function canonicalizeSelection(
  value: unknown,
  discoveredModels?: readonly AntigravityDiscoveredModel[],
): { canonical: string; decoded: string; baseRawId: string } | null {
  if (typeof value !== 'string' || !isAntigravityModelSelectionId(value)) {
    return null;
  }

  const decoded = decodeAntigravityModelSelectionId(value);
  if (!decoded) {
    return null;
  }

  const baseRawId = resolveAntigravityBaseModelRawId(decoded, discoveredModels);
  const canonical = encodeAntigravityModelSelectionId(baseRawId);
  return canonical ? { canonical, decoded, baseRawId } : null;
}

export const antigravitySettingsReconciler = createProviderSettingsReconciler({
  providerId: 'antigravity',
  envHashKeys: ANTIGRAVITY_ENV_HASH_KEYS,
  // Catalog refreshes track CLI/env changes via catalogFingerprint stale-while-revalidate.
  clearDiscoveryState: () => false,
  getSettings: getAntigravityProviderSettings,
  updateSettings: updateAntigravityProviderSettings,
  normalizeModelVariantSettings(settings: Record<string, unknown>): boolean {
    let changed = false;
    const antigravitySettings = getAntigravityProviderSettings(settings);
    const { discoveredModels } = antigravitySettings;

    const canonicalModelInfo = canonicalizeSelection(settings.model, discoveredModels);
    if (
      typeof settings.model === 'string'
      && canonicalModelInfo
      && settings.model !== canonicalModelInfo.canonical
    ) {
      settings.model = canonicalModelInfo.canonical;
      changed = true;

      if (canonicalModelInfo.decoded !== canonicalModelInfo.baseRawId) {
        const inlineEffort = extractAntigravityModelEffort(canonicalModelInfo.decoded).effort;
        const baseModel = findAntigravityBaseModel(canonicalModelInfo.baseRawId, discoveredModels);
        if (
          inlineEffort
          && baseModel
          && baseModel.supportedReasoningEfforts.includes(inlineEffort)
        ) {
          if (typeof settings.effortLevel !== 'string' || !settings.effortLevel.trim()) {
            settings.effortLevel = inlineEffort;
          }
          if (!antigravitySettings.preferredThinkingByModel[canonicalModelInfo.baseRawId]) {
            updateAntigravityProviderSettings(settings, {
              preferredThinkingByModel: {
                ...antigravitySettings.preferredThinkingByModel,
                [canonicalModelInfo.baseRawId]: inlineEffort,
              },
            });
          }
        }
      }
    }

    const canonicalTitleInfo = canonicalizeSelection(settings.titleGenerationModel, discoveredModels);
    if (
      typeof settings.titleGenerationModel === 'string'
      && canonicalTitleInfo
      && settings.titleGenerationModel !== canonicalTitleInfo.canonical
    ) {
      settings.titleGenerationModel = canonicalTitleInfo.canonical;
      changed = true;
    }

    const savedProviderModelRaw = settings.savedProviderModel;
    if (
      savedProviderModelRaw
      && typeof savedProviderModelRaw === 'object'
      && !Array.isArray(savedProviderModelRaw)
    ) {
      const savedProviderModel = savedProviderModelRaw as Record<string, unknown>;
      const canonicalSavedInfo = canonicalizeSelection(savedProviderModel.antigravity, discoveredModels);
      if (
        typeof savedProviderModel.antigravity === 'string'
        && canonicalSavedInfo
        && savedProviderModel.antigravity !== canonicalSavedInfo.canonical
      ) {
        savedProviderModel.antigravity = canonicalSavedInfo.canonical;
        changed = true;
      }
    }

    return changed;
  },
});
