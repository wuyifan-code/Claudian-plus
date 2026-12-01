import { decodeProviderModelSelectionId } from '../../../core/providers/modelSelection';
import { formatReasoningValueLabel } from '../../../core/providers/reasoning';
import type {
  ProviderChatUIConfig,
  ProviderIconSvg,
  ProviderReasoningOption,
  ProviderUIOption,
} from '../../../core/providers/types';
import { ANTIGRAVITY_PROVIDER_ICON } from '../../../shared/icons';
import {
  type AntigravityBaseModel,
  buildAntigravityBaseModels,
  decodeAntigravityModelSelectionId,
  DEFAULT_ANTIGRAVITY_MODEL_ID,
  encodeAntigravityModelSelectionId,
  extractAntigravityModelEffort,
  findAntigravityBaseModel,
  getAntigravityModelContextWindow,
  isAntigravityModelSelectionId,
  looksLikeAntigravityModel,
  normalizeAntigravityReasoningEffort,
  resolveAntigravityBaseModelRawId,
  resolveAntigravityContextLimit,
  toAntigravityRuntimeModelId,
} from '../models';
import { ANTIGRAVITY_PROVIDER_ID } from '../runtime/AntigravityLaunchSpec';
import {
  getAntigravityProviderSettings,
  updateAntigravityProviderSettings,
} from '../settings';

function pushOption(options: ProviderUIOption[], seenValues: Set<string>, option: ProviderUIOption): void {
  if (seenValues.has(option.value)) {
    return;
  }

  seenValues.add(option.value);
  options.push(option);
}

function getSavedAntigravityModelSelection(settings: Record<string, unknown>): string {
  return (settings.savedProviderModel
    && typeof settings.savedProviderModel === 'object'
    && !Array.isArray(settings.savedProviderModel)
    && typeof (settings.savedProviderModel as Record<string, unknown>).antigravity === 'string')
    ? (settings.savedProviderModel as Record<string, string>).antigravity
    : '';
}

function resolveDisplayLabel(
  baseModel: AntigravityBaseModel,
  aliases: Record<string, string>,
): string {
  return aliases[baseModel.baseRawId]?.trim()
    || aliases[baseModel.encodedBaseId]?.trim()
    || baseModel.label;
}

function getVisibleBaseModels(settings: Record<string, unknown>): AntigravityBaseModel[] {
  const antigravitySettings = getAntigravityProviderSettings(settings);
  const allBaseModels = buildAntigravityBaseModels(antigravitySettings.discoveredModels);
  if (antigravitySettings.visibleModels === null) {
    return allBaseModels;
  }

  const visibleIds = new Set(
    antigravitySettings.visibleModels.map((entry) =>
      resolveAntigravityBaseModelRawId(entry, antigravitySettings.discoveredModels).toLowerCase(),
    ),
  );
  return allBaseModels.filter((model) => visibleIds.has(model.baseRawId.toLowerCase()));
}

function resolveBaseModelForSelection(
  model: string,
  settings: Record<string, unknown>,
): AntigravityBaseModel | null {
  const antigravitySettings = getAntigravityProviderSettings(settings);
  return findAntigravityBaseModel(model, antigravitySettings.discoveredModels);
}

/**
 * Chat UI projection for Antigravity. Groups effort variants from CLI/default
 * catalogs into base models paired with per-model `EffortSlider` ladders.
 */
export const antigravityChatUIConfig: ProviderChatUIConfig = {
  getModelOptions(settings): ProviderUIOption[] {
    const antigravitySettings = getAntigravityProviderSettings(settings);
    const seenValues = new Set<string>();
    const options: ProviderUIOption[] = [];

    if (antigravitySettings.manualModelId) {
      const manualBaseId = resolveAntigravityBaseModelRawId(
        antigravitySettings.manualModelId,
        antigravitySettings.discoveredModels,
      );
      const matchedBase = findAntigravityBaseModel(manualBaseId, antigravitySettings.discoveredModels);
      pushOption(options, seenValues, {
        description: 'Manual model id from provider settings',
        label: matchedBase
          ? resolveDisplayLabel(matchedBase, antigravitySettings.modelAliases)
          : antigravitySettings.manualModelId,
        value: encodeAntigravityModelSelectionId(manualBaseId),
      });
    }

    for (const baseModel of getVisibleBaseModels(settings)) {
      pushOption(options, seenValues, {
        description: baseModel.description,
        label: resolveDisplayLabel(baseModel, antigravitySettings.modelAliases),
        value: baseModel.encodedBaseId,
      });
    }

    // Pin selections existing conversations already use so catalog or filter
    // changes never strand them.
    const pinnedSelections = [
      typeof settings.model === 'string' ? settings.model : '',
      getSavedAntigravityModelSelection(settings),
    ];
    for (const selection of pinnedSelections) {
      if (!selection || !isAntigravityModelSelectionId(selection)) {
        continue;
      }

      const canonicalValue = this.normalizeModelVariant(selection, settings);
      const matchedBase = resolveBaseModelForSelection(canonicalValue, settings);
      pushOption(options, seenValues, {
        description: 'Selected in an existing session',
        label: matchedBase
          ? resolveDisplayLabel(matchedBase, antigravitySettings.modelAliases)
          : toAntigravityRuntimeModelId(canonicalValue, antigravitySettings.discoveredModels),
        value: canonicalValue,
      });
    }

    return options;
  },

  getDefaultModel(settings): string | null {
    const antigravitySettings = getAntigravityProviderSettings(settings);
    if (antigravitySettings.manualModelId) {
      const baseId = resolveAntigravityBaseModelRawId(
        antigravitySettings.manualModelId,
        antigravitySettings.discoveredModels,
      );
      return encodeAntigravityModelSelectionId(baseId);
    }

    const visibleBaseModels = getVisibleBaseModels(settings);
    const defaultBaseId = resolveAntigravityBaseModelRawId(
      DEFAULT_ANTIGRAVITY_MODEL_ID,
      antigravitySettings.discoveredModels,
    );
    const preferredDefault = visibleBaseModels.find(
      (model) => model.baseRawId.toLowerCase() === defaultBaseId.toLowerCase(),
    );
    if (preferredDefault) {
      return preferredDefault.encodedBaseId;
    }

    if (visibleBaseModels.length > 0) {
      return visibleBaseModels[0].encodedBaseId;
    }

    return encodeAntigravityModelSelectionId(defaultBaseId);
  },

  ownsModel(model: string, settings?: Record<string, unknown>): boolean {
    if (!model || !model.trim()) {
      return false;
    }
    const decodedSelection = decodeProviderModelSelectionId(model);
    if (decodedSelection) {
      return decodedSelection.providerId === ANTIGRAVITY_PROVIDER_ID;
    }
    const discovered = settings ? getAntigravityProviderSettings(settings).discoveredModels : undefined;
    const runtimeModel = toAntigravityRuntimeModelId(model, discovered);
    if (looksLikeAntigravityModel(runtimeModel, discovered)) {
      return true;
    }
    if (settings) {
      const options = this.getModelOptions(settings);
      if (options.some(opt =>
        opt.value === model
        || toAntigravityRuntimeModelId(opt.value, discovered) === runtimeModel
        || opt.label.toLowerCase() === model.toLowerCase()
      )) {
        return true;
      }
    }
    return false;
  },

  isAdaptiveReasoningModel(model: string, settings: Record<string, unknown>): boolean {
    return this.getReasoningOptions(model, settings).length > 0;
  },

  getReasoningOptions(model: string, settings: Record<string, unknown>): ProviderReasoningOption[] {
    const baseModel = resolveBaseModelForSelection(model, settings);
    if (!baseModel || baseModel.supportedReasoningEfforts.length === 0) {
      return [];
    }

    return baseModel.supportedReasoningEfforts.map((level) => ({
      value: level,
      label: formatReasoningValueLabel(level),
    }));
  },

  getDefaultReasoningValue(model: string, settings: Record<string, unknown>): string {
    const baseModel = resolveBaseModelForSelection(model, settings);
    if (!baseModel || baseModel.supportedReasoningEfforts.length === 0) {
      return '';
    }

    const antigravitySettings = getAntigravityProviderSettings(settings);
    const preferred = normalizeAntigravityReasoningEffort(
      antigravitySettings.preferredThinkingByModel[baseModel.baseRawId],
    );
    if (preferred && baseModel.supportedReasoningEfforts.includes(preferred)) {
      return preferred;
    }

    return baseModel.defaultReasoningEffort || baseModel.supportedReasoningEfforts[0] || '';
  },

  getContextWindowSize(model: string, customLimits?: Record<string, number>): number {
    return resolveAntigravityContextLimit(model, customLimits)
      ?? getAntigravityModelContextWindow(model);
  },

  hasContextWindowOverride(model: string, customLimits?: Record<string, number>): boolean {
    return resolveAntigravityContextLimit(model, customLimits) !== null;
  },

  isDefaultModel(model: string): boolean {
    return isAntigravityModelSelectionId(model) || looksLikeAntigravityModel(model);
  },

  applyModelDefaults(model: string, settings: unknown): void {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return;
    }

    const settingsBag = settings as Record<string, unknown>;
    if (!this.ownsModel(model, settingsBag)) {
      settingsBag.model = '';
      return;
    }

    const antigravitySettings = getAntigravityProviderSettings(settingsBag);
    const normalizedSelection = this.normalizeModelVariant(model, settingsBag);
    settingsBag.model = normalizedSelection;

    const baseModel = resolveBaseModelForSelection(normalizedSelection, settingsBag);
    if (!baseModel || baseModel.supportedReasoningEfforts.length === 0) {
      settingsBag.effortLevel = '';
      return;
    }

    const preferred = normalizeAntigravityReasoningEffort(
      antigravitySettings.preferredThinkingByModel[baseModel.baseRawId],
    );
    if (preferred && baseModel.supportedReasoningEfforts.includes(preferred)) {
      settingsBag.effortLevel = preferred;
      return;
    }

    const decodedRaw = decodeAntigravityModelSelectionId(model)
      ?? toAntigravityRuntimeModelId(model, antigravitySettings.discoveredModels);
    const inlineEffort = decodedRaw !== baseModel.baseRawId
      ? extractAntigravityModelEffort(decodedRaw).effort
      : null;
    if (inlineEffort && baseModel.supportedReasoningEfforts.includes(inlineEffort)) {
      settingsBag.effortLevel = inlineEffort;
      return;
    }

    settingsBag.effortLevel = this.getDefaultReasoningValue(normalizedSelection, settingsBag);
  },

  applyModelProjectionDefaults(model: string, settings: unknown): void {
    this.applyModelDefaults(model, settings);
  },

  applyReasoningSelection(model: string, value: string, settings: unknown): void {
    if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
      return;
    }

    const settingsBag = settings as Record<string, unknown>;
    const baseModel = resolveBaseModelForSelection(model, settingsBag);
    if (!baseModel || baseModel.supportedReasoningEfforts.length === 0) {
      return;
    }

    const antigravitySettings = getAntigravityProviderSettings(settingsBag);
    const nextPreferred = { ...antigravitySettings.preferredThinkingByModel };
    const effort = normalizeAntigravityReasoningEffort(value);

    if (
      !effort
      || !baseModel.supportedReasoningEfforts.includes(effort)
      || effort === baseModel.defaultReasoningEffort
    ) {
      delete nextPreferred[baseModel.baseRawId];
    } else {
      nextPreferred[baseModel.baseRawId] = effort;
    }

    updateAntigravityProviderSettings(settingsBag, {
      preferredThinkingByModel: nextPreferred,
    });
  },

  normalizeModelVariant(model: string, settings: Record<string, unknown>): string {
    if (!model || !model.trim()) {
      return model;
    }

    const discovered = settings ? getAntigravityProviderSettings(settings).discoveredModels : undefined;
    if (isAntigravityModelSelectionId(model) || looksLikeAntigravityModel(model, discovered)) {
      return encodeAntigravityModelSelectionId(resolveAntigravityBaseModelRawId(model, discovered));
    }
    return model;
  },

  getCustomModelIds(): Set<string> {
    return new Set<string>();
  },

  getModeSelector(): null {
    return null;
  },

  getProviderIcon(): ProviderIconSvg {
    return ANTIGRAVITY_PROVIDER_ICON;
  },
};
