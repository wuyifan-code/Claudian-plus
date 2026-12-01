import type {
  ProviderChatUIConfig,
  ProviderIconSvg,
  ProviderPermissionModeToggleConfig,
  ProviderUIOption,
} from '../../../core/providers/types';
import { localeText } from '../../../i18n/i18n';
import { DEEPSEEK_PROVIDER_ICON } from '../../../shared/icons';
import { decodeDshModelId, DSH_DEFAULT_MODEL_ID, encodeDshModelId, isDshModelId } from '../models';
import { getDshProviderSettings, updateDshProviderSettings } from '../settings';

const DSH_PERMISSION_MODE_TOGGLE: ProviderPermissionModeToggleConfig = {
  inactiveValue: 'normal',
  inactiveLabel: localeText('安全', 'Safe'),
  activeValue: 'yolo',
  activeLabel: 'YOLO',
};

function getModel(model: string, settings: Record<string, unknown>) {
  return getDshProviderSettings(settings).models.find(entry => encodeDshModelId(entry.provider, entry.model) === model);
}

function resolveModelReasoning(
  model: string,
  settings: Record<string, unknown>,
  currentEffort: unknown,
): string {
  const metadata = getModel(model, settings);
  const levels = metadata?.reasoning ?? [];
  if (levels.length === 0) return '';
  const preferred = getDshProviderSettings(settings).preferredThinkingByModel?.[model];
  if (preferred && levels.includes(preferred)) {
    return preferred;
  }
  if (typeof currentEffort === 'string' && levels.includes(currentEffort)) {
    return currentEffort;
  }
  if (metadata?.defaultReasoning && levels.includes(metadata.defaultReasoning)) {
    return metadata.defaultReasoning;
  }
  return levels[0] ?? '';
}

function applyDefaults(model: string, settings: unknown): void {
  if (!isDshModelId(model) || !settings || typeof settings !== 'object' || Array.isArray(settings)) return;
  const bag = settings as Record<string, unknown>;
  bag.model = model;
  bag.effortLevel = resolveModelReasoning(model, bag, bag.effortLevel);
  updateDshProviderSettings(bag, { selectedModel: model });
}

function applyProjectionDefaults(model: string, settings: unknown): void {
  if (!isDshModelId(model) || !settings || typeof settings !== 'object' || Array.isArray(settings)) return;
  const bag = settings as Record<string, unknown>;
  bag.model = model;
  bag.effortLevel = resolveModelReasoning(model, bag, bag.effortLevel);
}

function applyReasoningSelection(model: string, value: string, settings: unknown): void {
  if (!isDshModelId(model) || !settings || typeof settings !== 'object' || Array.isArray(settings)) return;
  const bag = settings as Record<string, unknown>;
  const levels = getModel(model, bag)?.reasoning ?? [];
  if (levels.length === 0) return;
  const current = getDshProviderSettings(bag).preferredThinkingByModel ?? {};
  const next = { ...current };
  const trimmed = value.trim();
  if (trimmed && levels.includes(trimmed)) {
    next[model] = trimmed;
  } else {
    delete next[model];
  }
  updateDshProviderSettings(bag, { preferredThinkingByModel: next });
}

export const dshChatUIConfig: ProviderChatUIConfig = {
  getModelOptions(settings) {
    const config = getDshProviderSettings(settings);
    const options: ProviderUIOption[] = config.models.map(model => ({
      value: encodeDshModelId(model.provider, model.model), label: model.label, group: model.provider,
    }));
    const nativeDefault = config.models.find(model => model.isDefault);
    const defaultLabel = nativeDefault
      ? `${nativeDefault.label} (${localeText('Harness 默认', 'Harness default')})`
      : 'DeepSeek Harness native default';
    const pinned = [config.selectedModel ?? DSH_DEFAULT_MODEL_ID, settings.model,
      (settings.savedProviderModel as Record<string, unknown> | undefined)?.dsh];
    for (const selection of pinned) {
      if (typeof selection !== 'string' || !isDshModelId(selection) || options.some(option => option.value === selection)) continue;
      const decoded = decodeDshModelId(selection);
      options.push({ value: selection, label: decoded ? `${decoded.provider}/${decoded.model}` : defaultLabel });
    }
    return options.length ? options : [{ value: DSH_DEFAULT_MODEL_ID, label: defaultLabel }];
  },
  getDefaultModel(settings) { return getDshProviderSettings(settings).selectedModel ?? DSH_DEFAULT_MODEL_ID; },
  ownsModel: isDshModelId,
  isAdaptiveReasoningModel(model, settings) { return !!getModel(model, settings)?.reasoning?.length; },
  getReasoningOptions(model, settings) {
    return (getModel(model, settings)?.reasoning ?? []).map(value => ({ value, label: value }));
  },
  getDefaultReasoningValue(model, settings) {
    const metadata = getModel(model, settings);
    const levels = metadata?.reasoning ?? [];
    if (levels.length === 0) return '';
    const preferred = getDshProviderSettings(settings).preferredThinkingByModel?.[model];
    if (preferred && levels.includes(preferred)) {
      return preferred;
    }
    return metadata?.defaultReasoning ?? levels[0] ?? '';
  },
  getContextWindowSize(model, customLimits, settings) {
    const custom = customLimits?.[model];
    if (typeof custom === 'number' && Number.isFinite(custom) && custom > 0) return custom;
    return settings ? getModel(model, settings)?.contextWindow ?? 0 : 0;
  },
  isDefaultModel(model) { return model === DSH_DEFAULT_MODEL_ID; },
  applyModelDefaults: applyDefaults,
  applyModelProjectionDefaults: applyProjectionDefaults,
  applyReasoningSelection,
  normalizeModelVariant(model) { return model; },
  getCustomModelIds() { return new Set<string>(); },
  getPermissionModeToggle() { return DSH_PERMISSION_MODE_TOGGLE; },
  getModeSelector() { return null; },
  getProviderIcon(): ProviderIconSvg { return DEEPSEEK_PROVIDER_ICON; },
};
