import {
  ANTIGRAVITY_MODEL_DISCOVERY_SUPPORT,
  ANTIGRAVITY_MODEL_PREFIX,
  ANTIGRAVITY_REASONING_EFFORT_SUPPORT,
  buildAntigravityBaseModels,
  decodeAntigravityModelSelectionId,
  DEFAULT_ANTIGRAVITY_MODEL_ID,
  DEFAULT_ANTIGRAVITY_MODELS,
  encodeAntigravityModelSelectionId,
  extractAntigravityModelEffort,
  isAntigravityModelSelectionId,
  looksLikeAntigravityModel,
  normalizeAntigravityManualModelId,
  parseAntigravityCliModelsOutput,
  resolveAntigravityBaseModelRawId,
  resolveAntigravityContextLimit,
  resolveAntigravityRuntimeLaunchSelection,
  toAntigravityRuntimeModelId,
} from '@/providers/antigravity/models';

describe('antigravity model selection encoding', () => {
  it('namespaces bare model ids so they cannot collide with other providers', () => {
    expect(encodeAntigravityModelSelectionId('gemini-3.8-flash-low'))
      .toBe('antigravity/gemini-3.8-flash-low');
    // The namespaced id must not equal a bare id another provider could own.
    expect(encodeAntigravityModelSelectionId('gemini-3.8-flash-low'))
      .not.toBe('gemini-3.8-flash-low');
  });

  it('is idempotent for already-namespaced ids', () => {
    const namespaced = 'antigravity/gemini-3.8-flash-low';
    expect(encodeAntigravityModelSelectionId(namespaced)).toBe(namespaced);
  });

  it('trims surrounding whitespace before prefixing', () => {
    expect(encodeAntigravityModelSelectionId('  gemini-3.1-pro-high  '))
      .toBe('antigravity/gemini-3.1-pro-high');
  });

  it('returns an empty string for empty input', () => {
    expect(encodeAntigravityModelSelectionId('')).toBe('');
    expect(encodeAntigravityModelSelectionId('   ')).toBe('');
  });

  it('never claims ids namespaced for another provider', () => {
    expect(decodeAntigravityModelSelectionId('opencode/gemini-3.8-flash-low')).toBeNull();
    expect(decodeAntigravityModelSelectionId('claude-code/gemini-3.8-flash-low')).toBeNull();
    expect(isAntigravityModelSelectionId('opencode/gemini-3.8-flash-low')).toBe(false);
  });

  it('decodes its own namespaced ids and rejects bare ids', () => {
    expect(decodeAntigravityModelSelectionId('antigravity/gemini-3.8-flash-low'))
      .toBe('gemini-3.8-flash-low');
    expect(decodeAntigravityModelSelectionId('gemini-3.8-flash-low')).toBeNull();
    expect(decodeAntigravityModelSelectionId('')).toBeNull();
    expect(decodeAntigravityModelSelectionId('antigravity/')).toBeNull();
  });

  it('round-trips a manual model id through encode and toRuntimeModelId', () => {
    const encoded = encodeAntigravityModelSelectionId('gemini-3.1-pro-low');
    expect(isAntigravityModelSelectionId(encoded)).toBe(true);
    expect(toAntigravityRuntimeModelId(encoded)).toBe('gemini-3.1-pro-low');
    // Bare runtime ids pass through unchanged, as the core encoding does.
    expect(toAntigravityRuntimeModelId('gemini-3.1-pro-low')).toBe('gemini-3.1-pro-low');
    // Another provider's namespace is never stripped.
    expect(toAntigravityRuntimeModelId('opencode/gemini-3.1-pro-low'))
      .toBe('opencode/gemini-3.1-pro-low');
  });

  it('maps display labels to valid CLI model slugs', () => {
    expect(toAntigravityRuntimeModelId('Gemini 3.8 Flash (High)')).toBe('gemini-3.8-flash-high');
    expect(toAntigravityRuntimeModelId('Gemini 3.1 Pro (Low)')).toBe('gemini-3.1-pro-low');
  });

  it('keeps the provider namespace constant aligned with the encoding', () => {
    expect(ANTIGRAVITY_MODEL_PREFIX).toBe('antigravity/');
    expect(encodeAntigravityModelSelectionId('x').startsWith(ANTIGRAVITY_MODEL_PREFIX)).toBe(true);
  });
});

describe('DEFAULT_ANTIGRAVITY_MODELS', () => {
  it('includes default models verified against live AGY CLI 1.5.10', () => {
    expect(DEFAULT_ANTIGRAVITY_MODELS.length).toBeGreaterThan(0);
    expect(DEFAULT_ANTIGRAVITY_MODELS.some(m => m.rawId === DEFAULT_ANTIGRAVITY_MODEL_ID)).toBe(true);
    expect(DEFAULT_ANTIGRAVITY_MODEL_ID).toBe('gemini-4-argon-medium');
    expect(DEFAULT_ANTIGRAVITY_MODELS.some(m => m.rawId === 'gemini-4-hydrogen-xhigh')).toBe(true);
    expect(DEFAULT_ANTIGRAVITY_MODELS.some(m => m.rawId === 'gemini-pro-orchestrator-g1-pro')).toBe(true);
    expect(DEFAULT_ANTIGRAVITY_MODELS.some(m => m.rawId === 'claude-opus-5-5-medium')).toBe(true);
    expect(DEFAULT_ANTIGRAVITY_MODELS.some(m => m.rawId === 'gpt-oss-120b-medium')).toBe(true);
  });
});

describe('looksLikeAntigravityModel', () => {
  it('identifies gemini, antigravity namespaced, and known hosted models', () => {
    expect(looksLikeAntigravityModel('gemini-3.8-flash-high')).toBe(true);
    expect(looksLikeAntigravityModel('antigravity/gemini-3.8-flash-low')).toBe(true);
    expect(looksLikeAntigravityModel('Gemini 3.8 Flash (High)')).toBe(true);
    expect(looksLikeAntigravityModel('claude-opus-5-5')).toBe(true);
    expect(looksLikeAntigravityModel('claude-sonnet-5-5-high')).toBe(true);
    expect(looksLikeAntigravityModel('claude-3-5-sonnet')).toBe(false);
    expect(looksLikeAntigravityModel('gpt-4o')).toBe(false);
    expect(looksLikeAntigravityModel('')).toBe(false);
  });
});

describe('normalizeAntigravityManualModelId', () => {
  it('trims string input and rejects everything else', () => {
    expect(normalizeAntigravityManualModelId('  gemini-3.8-flash-medium  '))
      .toBe('gemini-3.8-flash-medium');
    expect(normalizeAntigravityManualModelId(42)).toBe('');
    expect(normalizeAntigravityManualModelId(null)).toBe('');
    expect(normalizeAntigravityManualModelId(undefined)).toBe('');
  });
});

describe('capability declarations', () => {
  it('declares reasoning effort supported for AGY models', () => {
    expect(ANTIGRAVITY_REASONING_EFFORT_SUPPORT.supported).toBe(true);
    expect(ANTIGRAVITY_REASONING_EFFORT_SUPPORT.levels).toContain('xhigh');
    expect(ANTIGRAVITY_REASONING_EFFORT_SUPPORT.reason).toMatch(/effort|thought_level/i);
  });

  it('declares CLI model discovery available via agy models and acp', () => {
    expect(ANTIGRAVITY_MODEL_DISCOVERY_SUPPORT.available).toBe(true);
    expect(ANTIGRAVITY_MODEL_DISCOVERY_SUPPORT.reason).toMatch(/agy models|acp/i);
  });
});

describe('AGY model discovery parsing, grouping, and runtime effort resolution', () => {
  const LIVE_AGY_MODELS_STDOUT = [
    'Fetching available models...',
    'gemini-4-argon-medium\tGemini 4 Argon (Medium)',
    'gemini-4-argon-high\tGemini 4 Argon (High)',
    'gemini-4-argon-low\tGemini 4 Argon (Low)',
    'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
    'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
    'gemini-4-hydrogen-medium\tGemini 4 Hydrogen (Medium)',
    'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
    'gemini-pro-orchestrator-g1-pro\tOrchestrator (Argon)',
    'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
    'gemini-3.8-flash-medium\tGemini 3.8 Flash (Medium)',
    'gemini-3.8-flash-low\tGemini 3.8 Flash (Low)',
    'claude-opus-5-5-low\tClaude Opus 5.5 (Low)',
    'claude-opus-5-5-medium\tClaude Opus 5.5 (Medium)',
    'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
    'claude-sonnet-5-5-low\tClaude Sonnet 5.5 (Low)',
    'claude-sonnet-5-5-medium\tClaude Sonnet 5.5 (Medium)',
    'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
    'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
  ].join('\n');

  it('parses tab-separated agy models output and skips preamble/noise lines', () => {
    const parsed = parseAntigravityCliModelsOutput(LIVE_AGY_MODELS_STDOUT);
    expect(parsed).toHaveLength(18);
    expect(parsed[0]).toEqual({
      rawId: 'gemini-4-argon-medium',
      label: 'Gemini 4 Argon (Medium)',
    });
    expect(parsed.some(m => m.rawId === 'gemini-4-hydrogen-xhigh')).toBe(true);
    expect(parseAntigravityCliModelsOutput('Fetching available models...\n│ box │ table │')).toEqual([]);
  });

  it('extracts trailing effort suffixes cleanly', () => {
    expect(extractAntigravityModelEffort('gemini-4-hydrogen-xhigh')).toEqual({
      baseRawId: 'gemini-4-hydrogen',
      effort: 'xhigh',
    });
    expect(extractAntigravityModelEffort('gemini-pro-orchestrator-g1-pro')).toEqual({
      baseRawId: 'gemini-pro-orchestrator-g1-pro',
      effort: null,
    });
  });

  it('folds multi-variant families into base models while keeping singletons unsplit', () => {
    const parsed = parseAntigravityCliModelsOutput(LIVE_AGY_MODELS_STDOUT);
    const baseModels = buildAntigravityBaseModels(parsed);

    expect(baseModels.map(m => m.baseRawId)).toEqual([
      'gemini-4-argon',
      'gemini-4-hydrogen',
      'gemini-pro-orchestrator-g1-pro',
      'gemini-3.8-flash',
      'claude-opus-5-5',
      'claude-sonnet-5-5',
      'gpt-oss-120b-medium',
    ]);

    const hydrogen = baseModels.find(m => m.baseRawId === 'gemini-4-hydrogen');
    expect(hydrogen).toMatchObject({
      baseRawId: 'gemini-4-hydrogen',
      encodedBaseId: 'antigravity/gemini-4-hydrogen',
      label: 'Gemini 4 Hydrogen',
      supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
      defaultReasoningEffort: 'medium',
      variantRawIds: {
        low: 'gemini-4-hydrogen-low',
        medium: 'gemini-4-hydrogen-medium',
        high: 'gemini-4-hydrogen-high',
        xhigh: 'gemini-4-hydrogen-xhigh',
      },
    });

    const gptOss = baseModels.find(m => m.baseRawId === 'gpt-oss-120b-medium');
    expect(gptOss).toMatchObject({
      baseRawId: 'gpt-oss-120b-medium',
      supportedReasoningEfforts: [],
      defaultReasoningEffort: '',
    });

    const orchestrator = baseModels.find(m => m.baseRawId === 'gemini-pro-orchestrator-g1-pro');
    expect(orchestrator?.supportedReasoningEfforts).toEqual([]);
  });

  it('resolves base selection + effort to variant rawId or base + --effort fallback', () => {
    const parsed = parseAntigravityCliModelsOutput(LIVE_AGY_MODELS_STDOUT);
    expect(resolveAntigravityBaseModelRawId('antigravity/gemini-4-hydrogen-xhigh', parsed))
      .toBe('gemini-4-hydrogen');

    expect(resolveAntigravityRuntimeLaunchSelection('antigravity/gemini-4-hydrogen', 'xhigh', parsed))
      .toEqual({ model: 'gemini-4-hydrogen-xhigh', effort: null });

    expect(resolveAntigravityRuntimeLaunchSelection('antigravity/gemini-4-argon', 'low', parsed))
      .toEqual({ model: 'gemini-4-argon-low', effort: null });

    // Singleton model drops unsupported effort cleanly.
    expect(resolveAntigravityRuntimeLaunchSelection('antigravity/gpt-oss-120b-medium', 'high', parsed))
      .toEqual({ model: 'gpt-oss-120b-medium', effort: null });

    // ACP-discovered base model without concrete variant slugs passes --effort directly.
    const acpModels = [{
      rawId: 'gemini-next-pro',
      label: 'Gemini Next Pro',
      supportedReasoningEfforts: ['low', 'medium', 'high'] as const,
      defaultReasoningEffort: 'medium' as const,
    }];
    expect(resolveAntigravityRuntimeLaunchSelection('antigravity/gemini-next-pro', 'high', acpModels))
      .toEqual({ model: 'gemini-next-pro', effort: 'high' });

    // Custom uncatalogued manual variant slug stays intact.
    expect(resolveAntigravityRuntimeLaunchSelection('antigravity/gemini-3.1-pro-high', undefined, parsed))
      .toEqual({ model: 'gemini-3.1-pro-high', effort: null });
  });

  it('matches pinned custom context limits across base ids and variant slugs', () => {
    expect(resolveAntigravityContextLimit('gemini-4-argon-high', {
      'antigravity/gemini-4-argon': 256_000,
    })).toBe(256_000);
  });
});
