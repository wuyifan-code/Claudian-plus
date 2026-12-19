import { encodeAntigravityModelSelectionId } from '@/providers/antigravity/models';
import { antigravityChatUIConfig } from '@/providers/antigravity/ui/AntigravityChatUIConfig';

const BASE_FLASH_MODEL_ID = 'antigravity/gemini-3.8-flash';
const LEGACY_FLASH_LOW_RAW_ID = 'gemini-3.8-flash-low';
const LEGACY_FLASH_LOW_ENCODED_ID = 'antigravity/gemini-3.8-flash-low';
const OTHER_ANTIGRAVITY_MODEL_ID = 'antigravity/gemini-3.1-pro-low';

function createSettingsBag(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    providerConfigs: {
      antigravity: { ...overrides },
    },
  };
}

describe('AntigravityChatUIConfig', () => {
  describe('model options', () => {
    it('folds variant defaults into base models while keeping singletons unsplit', () => {
      const options = antigravityChatUIConfig.getModelOptions(createSettingsBag());
      const values = options.map(opt => opt.value);

      expect(values).toContain('antigravity/gemini-4-argon');
      expect(values).toContain('antigravity/gemini-4-hydrogen');
      expect(values).toContain('antigravity/gemini-3.8-flash');
      expect(values).toContain('antigravity/gpt-oss-120b-medium');
      expect(values).toContain('antigravity/gemini-pro-orchestrator-g1-pro');
      expect(values).not.toContain('antigravity/gemini-4-hydrogen-xhigh');
      expect(values).not.toContain('antigravity/gemini-3.8-flash-high');
    });

    it('uses discoveredModels, visibleModels filter, and modelAliases when present', () => {
      const options = antigravityChatUIConfig.getModelOptions(createSettingsBag({
        discoveredModels: [
          { rawId: 'gemini-4-argon-low', label: 'Gemini 4 Argon (Low)' },
          { rawId: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
          { rawId: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
          { rawId: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
        ],
        visibleModels: ['gemini-4-hydrogen'],
        modelAliases: { 'gemini-4-hydrogen': 'Flagship H2' },
      }));

      expect(options).toEqual([
        {
          description: '',
          label: 'Flagship H2',
          value: 'antigravity/gemini-4-hydrogen',
        },
      ]);
    });

    it('offers the encoded manual model id at the top when configured', () => {
      const customId = 'custom-gemini-experimental';
      const options = antigravityChatUIConfig.getModelOptions(
        createSettingsBag({ manualModelId: customId }),
      );

      expect(options[0]).toEqual({
        description: 'Manual model id from provider settings',
        label: customId,
        value: `antigravity/${customId}`,
      });
      expect(options.some(opt => opt.value === 'antigravity/gemini-4-argon')).toBe(true);
    });

    it('pins selections that existing sessions already use in canonical base form', () => {
      const options = antigravityChatUIConfig.getModelOptions({
        model: OTHER_ANTIGRAVITY_MODEL_ID,
        savedProviderModel: {
          antigravity: LEGACY_FLASH_LOW_ENCODED_ID,
        },
        ...createSettingsBag({ manualModelId: 'custom-pin' }),
      });

      const values = options.map(option => option.value);
      expect(values).toContain(BASE_FLASH_MODEL_ID);
      expect(values).toContain(OTHER_ANTIGRAVITY_MODEL_ID);
    });

    it('never claims models owned by other providers', () => {
      const options = antigravityChatUIConfig.getModelOptions({
        model: 'openai-codex/gpt-5',
        savedProviderModel: { claude: 'claude-code/claude-sonnet-4' },
        ...createSettingsBag(),
      });

      const values = options.map(option => option.value);
      expect(values).not.toContain('openai-codex/gpt-5');
      expect(values).not.toContain('claude-code/claude-sonnet-4');
    });
  });

  describe('model ownership', () => {
    it('owns antigravity-namespaced and known Antigravity model selections', () => {
      expect(antigravityChatUIConfig.ownsModel(BASE_FLASH_MODEL_ID, createSettingsBag())).toBe(true);
      expect(antigravityChatUIConfig.ownsModel(OTHER_ANTIGRAVITY_MODEL_ID, createSettingsBag())).toBe(true);
      expect(antigravityChatUIConfig.ownsModel(LEGACY_FLASH_LOW_RAW_ID, createSettingsBag())).toBe(true);
      expect(antigravityChatUIConfig.ownsModel('Gemini 3.8 Flash (High)', createSettingsBag())).toBe(true);
      expect(antigravityChatUIConfig.ownsModel('openai-codex/gpt-5', createSettingsBag())).toBe(false);
      expect(antigravityChatUIConfig.ownsModel('claude-code/claude-sonnet-4', createSettingsBag())).toBe(false);
      expect(antigravityChatUIConfig.ownsModel('dsh/deepseek-official/deepseek-flash', createSettingsBag())).toBe(false);
      expect(antigravityChatUIConfig.ownsModel('', createSettingsBag())).toBe(false);
    });

    it('does not scan getModelOptions when rejecting another provider namespaced model id', () => {
      const getModelOptionsSpy = jest.spyOn(antigravityChatUIConfig, 'getModelOptions');
      try {
        expect(antigravityChatUIConfig.ownsModel('dsh/deepseek-official/deepseek-flash', createSettingsBag())).toBe(false);
        expect(antigravityChatUIConfig.ownsModel('openai-codex/gpt-5', createSettingsBag())).toBe(false);
        expect(getModelOptionsSpy).not.toHaveBeenCalled();
      } finally {
        getModelOptionsSpy.mockRestore();
      }
    });

    it('treats every antigravity selection as a provider default model', () => {
      expect(antigravityChatUIConfig.isDefaultModel(BASE_FLASH_MODEL_ID)).toBe(true);
      expect(antigravityChatUIConfig.isDefaultModel(LEGACY_FLASH_LOW_RAW_ID)).toBe(true);
      expect(antigravityChatUIConfig.isDefaultModel('openai-codex/gpt-5')).toBe(false);
    });
  });

  describe('default model', () => {
    it('defaults to the primary base model when no manual model is configured', () => {
      expect(antigravityChatUIConfig.getDefaultModel?.(createSettingsBag()) ?? null)
        .toBe('antigravity/gemini-4-argon');
      expect(antigravityChatUIConfig.getDefaultModel?.({} as Record<string, unknown>) ?? null)
        .toBe('antigravity/gemini-4-argon');
    });

    it('defaults to the encoded manual model base once configured', () => {
      expect(antigravityChatUIConfig.getDefaultModel?.(createSettingsBag({ manualModelId: LEGACY_FLASH_LOW_RAW_ID })))
        .toBe(BASE_FLASH_MODEL_ID);
    });
  });

  describe('reasoning effort ladder for EffortSlider', () => {
    it('exposes per-model effort options (low..high or low..xhigh) and hides singletons', () => {
      const bag = createSettingsBag();

      expect(antigravityChatUIConfig.isAdaptiveReasoningModel('antigravity/gemini-4-argon', bag)).toBe(true);
      expect(antigravityChatUIConfig.getReasoningOptions('antigravity/gemini-4-argon', bag)).toEqual([
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
      ]);
      expect(antigravityChatUIConfig.getDefaultReasoningValue('antigravity/gemini-4-argon', bag)).toBe('medium');

      expect(antigravityChatUIConfig.isAdaptiveReasoningModel('antigravity/gemini-4-hydrogen', bag)).toBe(true);
      expect(antigravityChatUIConfig.getReasoningOptions('antigravity/gemini-4-hydrogen', bag)).toEqual([
        { value: 'low', label: 'Low' },
        { value: 'medium', label: 'Medium' },
        { value: 'high', label: 'High' },
        { value: 'xhigh', label: 'Extra High' },
      ]);

      expect(antigravityChatUIConfig.isAdaptiveReasoningModel('antigravity/gpt-oss-120b-medium', bag)).toBe(false);
      expect(antigravityChatUIConfig.getReasoningOptions('antigravity/gpt-oss-120b-medium', bag)).toEqual([]);
      expect(antigravityChatUIConfig.getDefaultReasoningValue('antigravity/gpt-oss-120b-medium', bag)).toBe('');

      expect(antigravityChatUIConfig.isAdaptiveReasoningModel('antigravity/gemini-pro-orchestrator-g1-pro', bag)).toBe(false);
      expect(antigravityChatUIConfig.getReasoningOptions('antigravity/gemini-pro-orchestrator-g1-pro', bag)).toEqual([]);
    });

    it('persists per-model reasoning selection and clears it back to default', () => {
      const bag = createSettingsBag();
      antigravityChatUIConfig.applyReasoningSelection?.('antigravity/gemini-4-hydrogen', 'xhigh', bag);
      expect(antigravityChatUIConfig.getDefaultReasoningValue('antigravity/gemini-4-hydrogen', bag)).toBe('xhigh');
      expect((bag.providerConfigs as Record<string, Record<string, unknown>>).antigravity.preferredThinkingByModel)
        .toEqual({ 'gemini-4-hydrogen': 'xhigh' });

      // Resetting back to model default removes explicit override cleanly.
      antigravityChatUIConfig.applyReasoningSelection?.('antigravity/gemini-4-hydrogen', 'medium', bag);
      expect(antigravityChatUIConfig.getDefaultReasoningValue('antigravity/gemini-4-hydrogen', bag)).toBe('medium');
      expect((bag.providerConfigs as Record<string, Record<string, unknown>>).antigravity.preferredThinkingByModel)
        .toEqual({});
    });
  });

  describe('unavailable entry points', () => {
    it('provides no permission-mode toggle of any kind', () => {
      expect(antigravityChatUIConfig.getPermissionModeToggle).toBeUndefined();
      expect(antigravityChatUIConfig.resolvePermissionMode).toBeUndefined();
      expect(antigravityChatUIConfig.applyPermissionMode).toBeUndefined();
    });

    it('provides no plan-mode, service-tier, or bang-bash entry points', () => {
      expect(antigravityChatUIConfig.getModeSelector?.(createSettingsBag()) ?? null).toBeNull();
      expect(antigravityChatUIConfig.getServiceTierToggle).toBeUndefined();
      expect(antigravityChatUIConfig.isBangBashEnabled).toBeUndefined();
    });

    it('never advertises a bypass through any serialized config data', () => {
      const serialized = JSON.stringify(antigravityChatUIConfig);
      expect(serialized).not.toContain('yolo');
      expect(serialized).not.toContain('skip');
      expect(serialized).not.toContain('dangerous');
    });

    it('carries no entry point for skills, MCP, images, commands, or plan mode', () => {
      for (const key of Object.keys(antigravityChatUIConfig)) {
        expect(key).not.toMatch(/skill|mcp|image|command|plan|attach/i);
      }

      expect(Object.keys(antigravityChatUIConfig).sort()).toEqual([
        'applyModelDefaults',
        'applyModelProjectionDefaults',
        'applyReasoningSelection',
        'getContextWindowSize',
        'getCustomModelIds',
        'getDefaultModel',
        'getDefaultReasoningValue',
        'getModeSelector',
        'getModelOptions',
        'getProviderIcon',
        'getReasoningOptions',
        'hasContextWindowOverride',
        'isAdaptiveReasoningModel',
        'isDefaultModel',
        'normalizeModelVariant',
        'ownsModel',
      ]);
    });
  });

  describe('model defaults', () => {
    it('normalizes legacy variant selections to base model and preserves inline effort', () => {
      const settingsBag = createSettingsBag();
      antigravityChatUIConfig.applyModelDefaults(LEGACY_FLASH_LOW_ENCODED_ID, settingsBag);
      expect(settingsBag.model).toBe(BASE_FLASH_MODEL_ID);
      expect(settingsBag.effortLevel).toBe('low');
    });

    it('applies per-model default reasoning when selecting a base model', () => {
      const settingsBag = createSettingsBag({
        preferredThinkingByModel: { 'gemini-4-hydrogen': 'xhigh' },
      });
      antigravityChatUIConfig.applyModelDefaults('antigravity/gemini-4-hydrogen', settingsBag);
      expect(settingsBag.model).toBe('antigravity/gemini-4-hydrogen');
      expect(settingsBag.effortLevel).toBe('xhigh');
    });

    it('clears foreign models instead of adopting them', () => {
      const settingsBag = createSettingsBag({ manualModelId: LEGACY_FLASH_LOW_RAW_ID });
      antigravityChatUIConfig.applyModelDefaults('openai-codex/gpt-5', settingsBag);
      expect(settingsBag.model).toBe('');
    });

    it('normalizes owned selections to canonical base form and leaves foreign ids untouched', () => {
      expect(antigravityChatUIConfig.normalizeModelVariant(LEGACY_FLASH_LOW_ENCODED_ID, createSettingsBag()))
        .toBe(BASE_FLASH_MODEL_ID);
      expect(antigravityChatUIConfig.normalizeModelVariant(LEGACY_FLASH_LOW_RAW_ID, createSettingsBag()))
        .toBe(BASE_FLASH_MODEL_ID);
      expect(antigravityChatUIConfig.normalizeModelVariant('openai-codex/gpt-5', createSettingsBag()))
        .toBe('openai-codex/gpt-5');
    });

    it('reports no custom model ids from environment variables', () => {
      expect(antigravityChatUIConfig.getCustomModelIds({ ANOTHER_MODEL: 'x' })).toEqual(new Set());
    });
  });

  it('falls back to the model family window with custom overrides', () => {
    expect(antigravityChatUIConfig.getContextWindowSize(BASE_FLASH_MODEL_ID)).toBe(1_000_000);
    expect(antigravityChatUIConfig.getContextWindowSize(BASE_FLASH_MODEL_ID, {
      [BASE_FLASH_MODEL_ID]: 123_000,
    })).toBe(123_000);
  });

  describe('context window', () => {
    it('defaults Gemini models to the 1M window they run with', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('antigravity/gemini-4-argon'))
        .toBe(1_000_000);
      expect(antigravityChatUIConfig.getContextWindowSize('gemini-3.1-pro-low')).toBe(1_000_000);
    });

    it('keeps Claude-hosted Antigravity models on the 200K window', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('antigravity/claude-sonnet-5-5'))
        .toBe(200_000);
    });

    it('keeps the conservative default for an unknown model id', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('antigravity/custom-experimental'))
        .toBe(200_000);
    });

    it('honors a pin written under the encoded selection id when the runtime reports the raw id', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('gemini-3.8-flash-high', {
        'antigravity/gemini-3.8-flash-high': 300_000,
      })).toBe(300_000);
      expect(antigravityChatUIConfig.getContextWindowSize('gemini-4-argon-high', {
        'antigravity/gemini-4-argon': 320_000,
      })).toBe(320_000);
    });

    it('honors a pin written under the raw id when the selection id is passed in', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('antigravity/gemini-3.8-flash-high', {
        'gemini-3.8-flash-high': 600_000,
      })).toBe(600_000);
    });

    it('honors a pin written under a model label', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('antigravity/gemini-3.8-flash-high', {
        'Gemini 3.8 Flash (High)': 300_000,
      })).toBe(300_000);
    });

    it('reports whether the user pinned a window for this model', () => {
      expect(antigravityChatUIConfig.hasContextWindowOverride?.('gemini-3.8-flash-high', {
        'antigravity/gemini-3.8-flash-high': 300_000,
      })).toBe(true);
      expect(antigravityChatUIConfig.hasContextWindowOverride?.('gemini-3.8-flash-high', {}))
        .toBe(false);
      expect(antigravityChatUIConfig.hasContextWindowOverride?.('gemini-3.8-flash-high'))
        .toBe(false);
    });

    it('ignores an invalid pinned value', () => {
      expect(antigravityChatUIConfig.getContextWindowSize('gemini-3.8-flash-high', {
        'gemini-3.8-flash-high': 0,
      })).toBe(1_000_000);
      expect(antigravityChatUIConfig.getContextWindowSize('gemini-3.8-flash-high', {
        'gemini-3.8-flash-high': Number.NaN,
      })).toBe(1_000_000);
    });
  });

  it('round-trips the base model id through the shared selection encoding', () => {
    expect(encodeAntigravityModelSelectionId('gemini-3.8-flash')).toBe(BASE_FLASH_MODEL_ID);
  });

  it('provides the official Gemini / Antigravity SVG icon', () => {
    const icon = antigravityChatUIConfig.getProviderIcon?.();
    expect(icon).toBeDefined();
    expect(icon).toHaveProperty('path');
    expect(icon?.viewBox).toBe('0 0 24 24');
  });
});
