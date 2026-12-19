import {
  TEST_CODEX_MODEL,
  TEST_CODEX_MODEL_LABEL,
} from '@test/helpers/codexModels';
import { createMockEl } from '@test/helpers/mockElement';

import { ProviderRegistry } from '@/core/providers/ProviderRegistry';
import type { UsageInfo } from '@/core/types';
import {
  ContextUsageMeter,
  createInputToolbar,
  ExternalContextSelector,
  InterruptButton,
  McpServerSelector,
  ModelSelector,
  ModeSelector,
  PermissionToggle,
  ServiceTierToggle,
  SessionConfigPopover,
  ThinkingBudgetSelector,
} from '@/features/chat/ui/InputToolbar';

jest.mock('obsidian', () => ({
  Notice: jest.fn(),
  setIcon: jest.fn(),
}));

const mockShowOpenDialog = jest.fn();
jest.mock('electron', () => ({
  remote: {
    dialog: {
      showOpenDialog: (...args: unknown[]) => mockShowOpenDialog(...args),
    },
  },
}), { virtual: true });

function makeUsage(overrides: Partial<UsageInfo> = {}): UsageInfo {
  return {
    inputTokens: 0,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: 0,
    contextWindow: 200000,
    contextTokens: 0,
    percentage: 0,
    ...overrides,
  };
}

const DEFAULT_MODELS = [
  { value: 'haiku', label: 'Haiku', description: 'Fast and efficient' },
  { value: 'sonnet', label: 'Sonnet', description: 'Balanced performance' },
  { value: 'sonnet[1m]', label: 'Sonnet 1M', description: 'Balanced performance (1M context window)' },
  { value: 'opus', label: 'Opus', description: 'Most capable' },
  { value: 'opus[1m]', label: 'Opus 1M', description: 'Most capable (1M context window)' },
];

const EFFORT_OPTIONS = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Med' },
  { value: 'high', label: 'High' },
  { value: 'max', label: 'Max' },
];

const BUDGET_OPTIONS = [
  { value: 'off', label: 'Off', tokens: 0 },
  { value: 'low', label: 'Low', tokens: 4000 },
  { value: 'medium', label: 'Med', tokens: 8000 },
  { value: 'high', label: 'High', tokens: 16000 },
  { value: 'xhigh', label: 'Ultra', tokens: 32000 },
];

const DEFAULT_MODEL_VALUES = new Set(DEFAULT_MODELS.map(m => m.value));

function filterVisibleModels(
  models: typeof DEFAULT_MODELS,
  enableOpus1M: boolean,
  enableSonnet1M: boolean,
) {
  return models.filter((model) => {
    if (model.value === 'opus' || model.value === 'opus[1m]') {
      return enableOpus1M ? model.value === 'opus[1m]' : model.value === 'opus';
    }
    if (model.value === 'sonnet' || model.value === 'sonnet[1m]') {
      return enableSonnet1M ? model.value === 'sonnet[1m]' : model.value === 'sonnet';
    }
    return true;
  });
}

function createMockUIConfig() {
  return {
    getModelOptions: jest.fn().mockImplementation((settings: {
      enableOpus1M?: boolean;
      enableSonnet1M?: boolean;
      environmentVariables?: string;
    }) => {
      // Mimic real behavior: env-based custom models bypass 1M filtering
      if (settings.environmentVariables) {
        const match = settings.environmentVariables.match(/ANTHROPIC_MODEL=(\S+)/);
        if (match) {
          const value = match[1];
          const label = value.includes('/')
            ? value.split('/').pop() || value
            : value.replace(/-/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase());
          return [{ value, label }];
        }
      }
      return filterVisibleModels(
        DEFAULT_MODELS,
        settings.enableOpus1M ?? false,
        settings.enableSonnet1M ?? false,
      );
    }),
    isAdaptiveReasoningModel: jest.fn().mockImplementation((model: string) => {
      if (DEFAULT_MODEL_VALUES.has(model)) return true;
      return /claude-(haiku|sonnet|opus)-/.test(model);
    }),
    getReasoningOptions: jest.fn().mockImplementation((model: string) => {
      if (DEFAULT_MODEL_VALUES.has(model) || /claude-(haiku|sonnet|opus)-/.test(model)) {
        return EFFORT_OPTIONS;
      }
      return BUDGET_OPTIONS;
    }),
    getDefaultReasoningValue: jest.fn().mockReturnValue('high'),
    getContextWindowSize: jest.fn().mockReturnValue(200000),
    isDefaultModel: jest.fn().mockImplementation((model: string) =>
      DEFAULT_MODELS.some(m => m.value === model)
    ),
    applyModelDefaults: jest.fn(),
    normalizeModelVariant: jest.fn((model: string) => model),
    getPermissionModeToggle: jest.fn().mockReturnValue({
      inactiveValue: 'normal',
      inactiveLabel: 'Safe',
      activeValue: 'yolo',
      activeLabel: 'YOLO',
      planValue: 'plan',
      planLabel: 'PLAN',
    }),
    getServiceTierToggle: jest.fn().mockImplementation((settings: Record<string, unknown>) =>
      settings.model === TEST_CODEX_MODEL
        ? {
          inactiveValue: 'default',
          inactiveLabel: 'Standard',
          activeValue: 'fast',
          activeLabel: 'Fast',
          description: '1.5x speed, 2x credits',
        }
        : null
    ),
    getModeSelector: jest.fn().mockImplementation((settings: Record<string, unknown>) => ({
      activeValue: 'build',
      label: 'Mode',
      options: [
        { value: 'build', label: 'Build', description: 'Default editing agent' },
        { value: 'plan', label: 'Plan', description: 'Planning-first agent' },
      ],
      value: typeof settings.selectedMode === 'string' && settings.selectedMode
        ? settings.selectedMode
        : 'build',
    })),
  };
}

function createMockCallbacks(overrides: Record<string, any> = {}) {
  return {
    onInterrupt: jest.fn(),
    onModelChange: jest.fn().mockResolvedValue(undefined),
    onModeChange: jest.fn().mockResolvedValue(undefined),
    onThinkingBudgetChange: jest.fn().mockResolvedValue(undefined),
    onEffortLevelChange: jest.fn().mockResolvedValue(undefined),
    onServiceTierChange: jest.fn().mockResolvedValue(undefined),
    onPermissionModeChange: jest.fn().mockResolvedValue(undefined),
    onSandboxModeChange: jest.fn().mockResolvedValue(undefined),
    getSettings: jest.fn().mockReturnValue({
      model: 'sonnet',
      thinkingBudget: 'low',
      effortLevel: 'high',
      serviceTier: 'default',
      permissionMode: 'normal',
      selectedMode: 'build',
      enableOpus1M: false,
      enableSonnet1M: false,
    }),
    getEnvironmentVariables: jest.fn().mockReturnValue(''),
    getUIConfig: jest.fn().mockReturnValue(createMockUIConfig()),
    getCapabilities: jest.fn().mockReturnValue({
      providerId: 'claude',
      supportsPersistentRuntime: true,
      supportsNativeHistory: true,
      supportsPlanMode: true,
      supportsRewind: true,
      supportsFork: true,
      supportsProviderCommands: true,
      reasoningControl: 'effort',
    }),
    ...overrides,
  };
}

describe('ModelSelector', () => {
  let parentEl: any;
  let callbacks: ReturnType<typeof createMockCallbacks>;
  let selector: ModelSelector;

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    callbacks = createMockCallbacks();
    selector = new ModelSelector(parentEl, callbacks);
  });

  it('should create a container with model-selector class', () => {
    const container = parentEl.querySelector('.claudian-plus-model-selector');
    expect(container).not.toBeNull();
  });

  it('should display current model label', () => {
    // Default model is 'sonnet' which maps to 'Sonnet'
    const btn = parentEl.querySelector('.claudian-plus-model-btn');
    expect(btn).not.toBeNull();
    const label = btn?.querySelector('.claudian-plus-model-label');
    expect(label).not.toBeNull();
    expect(label?.textContent).toBe('Sonnet');
  });

  it('should display first model when current model not found', () => {
    callbacks.getSettings.mockReturnValue({
      model: 'nonexistent',
      thinkingBudget: 'low',
      serviceTier: 'default',
      permissionMode: 'normal',
      enableOpus1M: false,
      enableSonnet1M: false,
    });
    selector.updateDisplay();
    const label = parentEl.querySelector('.claudian-plus-model-label');
    expect(label?.textContent).toBe('Haiku');
  });

  it('should render model options in the dropdown list', () => {
    const dropdown = parentEl.querySelector('.claudian-plus-model-dropdown');
    expect(dropdown).not.toBeNull();
    const options = parentEl.querySelectorAll('.claudian-plus-model-option');
    expect(options.length).toBe(3);
    expect(options[0]?.querySelector('.claudian-plus-model-option-label')?.textContent ?? options[0]?.textContent).toContain('Haiku');
    expect(options[1]?.querySelector('.claudian-plus-model-option-label')?.textContent ?? options[1]?.textContent).toContain('Sonnet');
    expect(options[2]?.querySelector('.claudian-plus-model-option-label')?.textContent ?? options[2]?.textContent).toContain('Opus');
  });

  it('should toggle dropdown open on button click and close on outside click', () => {
    const btn = parentEl.querySelector('.claudian-plus-model-btn');
    expect(parentEl.querySelector('.claudian-plus-model-selector')?.hasClass('is-open')).toBe(false);

    btn?.dispatchEvent('click', { stopPropagation: () => {} });
    expect(parentEl.querySelector('.claudian-plus-model-selector')?.hasClass('is-open')).toBe(true);

    selector.close();
    expect(parentEl.querySelector('.claudian-plus-model-selector')?.hasClass('is-open')).toBe(false);
  });

  it('should mark current model as selected', () => {
    const options = parentEl.querySelectorAll('.claudian-plus-model-option');
    const sonnetOption = options.find((o: any) => o.querySelector('.claudian-plus-model-option-label')?.textContent === 'Sonnet');
    expect(sonnetOption?.hasClass('selected')).toBe(true);
  });

  it('should call onModelChange when option clicked', async () => {
    const options = parentEl.querySelectorAll('.claudian-plus-model-option');
    const opusOption = options.find((o: any) => o.querySelector('.claudian-plus-model-option-label')?.textContent === 'Opus');

    await opusOption?.dispatchEvent('click', { stopPropagation: () => {} });
    expect(callbacks.onModelChange).toHaveBeenCalledWith('opus');
  });

  it('should filter models in real-time when searching', () => {
    const manyModels = [
      { value: 'claude-3-7-sonnet', label: 'Claude 3.7 Sonnet', group: 'Anthropic' },
      { value: 'claude-3-5-haiku', label: 'Claude 3.5 Haiku', group: 'Anthropic' },
      { value: 'gpt-4o', label: 'GPT-4o', group: 'OpenAI' },
      { value: 'deepseek-r1', label: 'DeepSeek R1', group: 'DeepSeek', badges: ['Reasoning', 'CN-Hosted'] },
    ];
    const uiConfig = createMockUIConfig();
    uiConfig.getModelOptions.mockReturnValue(manyModels);
    callbacks.getUIConfig.mockReturnValue(uiConfig);

    selector.open();
    const searchInput = parentEl.querySelector('.claudian-plus-model-search-input');
    expect(searchInput).not.toBeNull();

    searchInput.value = 'deepseek';
    searchInput.dispatchEvent('input');

    const options = parentEl.querySelectorAll('.claudian-plus-model-option');
    expect(options.length).toBe(1);
    expect(options[0]?.querySelector('.claudian-plus-model-option-label')?.textContent).toBe('DeepSeek R1');
    const badges = options[0]?.querySelectorAll('.claudian-plus-model-badge') || [];
    expect(badges.some((b: any) => b.textContent?.includes('CN-Hosted'))).toBe(true);
  });

  it('should always show brand color on model button', () => {
    const btn = parentEl.querySelector('.claudian-plus-model-btn');
    expect(btn).toBeTruthy();
    expect(btn?.hasClass('ready')).toBe(false);
  });

  it('should use custom models from environment variables', () => {
    callbacks.getEnvironmentVariables.mockReturnValue(
      'CLAUDE_CODE_USE_BEDROCK=1\nANTHROPIC_MODEL=us.anthropic.claude-sonnet-4-20250514-v1:0'
    );
    callbacks.getSettings.mockReturnValue({
      model: 'us.anthropic.claude-sonnet-4-20250514-v1:0',
      thinkingBudget: 'low',
      permissionMode: 'normal',
      enableOpus1M: false,
      enableSonnet1M: false,
    });
    selector.renderOptions();
    selector.updateDisplay();
    // Custom models should be available in dropdown
    const label = parentEl.querySelector('.claudian-plus-model-label');
    expect(label?.textContent).toBeDefined();
  });

  it('should not filter custom env models when 1M toggles are enabled', () => {
    callbacks.getEnvironmentVariables.mockReturnValue(
      'ANTHROPIC_MODEL=opus'
    );
    callbacks.getSettings.mockReturnValue({
      model: 'opus',
      thinkingBudget: 'low',
      permissionMode: 'normal',
      enableOpus1M: true,
      enableSonnet1M: true,
    });

    selector.renderOptions();
    selector.updateDisplay();

    const label = parentEl.querySelector('.claudian-plus-model-label');
    expect(label?.textContent).toBe('Opus');
  });

  it('should render group separators when models have group field', () => {
    const groupedModels = [
      { value: 'opus', label: 'Opus', group: 'Claude' },
      { value: 'sonnet', label: 'Sonnet', group: 'Claude' },
      { value: TEST_CODEX_MODEL, label: TEST_CODEX_MODEL_LABEL, group: 'Codex' },
    ];
    const uiConfig = createMockUIConfig();
    uiConfig.getModelOptions.mockReturnValue(groupedModels);
    callbacks.getUIConfig.mockReturnValue(uiConfig);
    callbacks.getSettings.mockReturnValue({
      model: 'sonnet',
      thinkingBudget: 'low',
      effortLevel: 'high',
      serviceTier: 'default',
      permissionMode: 'normal',
    });

    selector.renderOptions();

    const groups = parentEl.querySelectorAll('.claudian-plus-model-group');
    expect(groups.length).toBe(2);
    expect(groups[0]?.textContent).toBe('Claude');
    expect(groups[1]?.textContent).toBe('Codex');
  });

  it('should not render group separators when models have no group field', () => {
    selector.renderOptions();

    const groups = parentEl.querySelectorAll('.claudian-plus-model-group');
    expect(groups.length).toBe(0);
  });

  it('should show 1M variants instead of standard variants when enabled', () => {
    callbacks.getSettings.mockReturnValue({
      model: 'opus[1m]',
      thinkingBudget: 'medium',
      serviceTier: 'default',
      permissionMode: 'normal',
      enableOpus1M: true,
      enableSonnet1M: true,
    });

    selector.renderOptions();
    selector.updateDisplay();

    const options = parentEl.querySelectorAll('.claudian-plus-model-option');
    expect(options.find((o: any) => o.querySelector('.claudian-plus-model-option-label')?.textContent === 'Opus 1M')).toBeDefined();
    expect(options.find((o: any) => o.querySelector('.claudian-plus-model-option-label')?.textContent === 'Sonnet 1M')).toBeDefined();
    expect(options.find((o: any) => o.querySelector('.claudian-plus-model-option-label')?.textContent === 'Opus')).toBeUndefined();
    expect(options.find((o: any) => o.querySelector('.claudian-plus-model-option-label')?.textContent === 'Sonnet')).toBeUndefined();
    expect(parentEl.querySelector('.claudian-plus-model-label')?.textContent).toBe('Opus 1M');
  });

  it('should not inject synthetic Reasoning badge into models', () => {
    const uiConfig = createMockUIConfig();
    uiConfig.isAdaptiveReasoningModel.mockReturnValue(true);
    callbacks.getUIConfig.mockReturnValue(uiConfig);
    selector.renderOptions();

    const badges = parentEl.querySelectorAll('.claudian-plus-model-badge');
    expect(Array.from(badges).some((b: any) => (b as any).textContent === 'Reasoning')).toBe(false);
  });

  it('should not fall back to active provider icon for models in a different provider group', () => {
    jest.spyOn(ProviderRegistry, 'getProviderDisplayName').mockReturnValue('Claude');
    const activeProviderIcon = { viewBox: '0 0 24 24', path: 'M0 0' };
    const customProviderIcon = { viewBox: '0 0 24 24', path: 'M1 1' };
    const mixedModels = [
      { value: 'active-m1', label: 'Active M1', group: 'Claude' },
      { value: 'other-m1', label: 'Other M1', group: 'OtherProvider' },
      { value: 'other-m2', label: 'Other M2', group: 'OtherProvider', providerIcon: customProviderIcon },
    ];

    const uiConfig = createMockUIConfig();
    (uiConfig as any).getProviderIcon = jest.fn().mockReturnValue(activeProviderIcon);
    uiConfig.getModelOptions.mockReturnValue(mixedModels);
    callbacks.getUIConfig.mockReturnValue(uiConfig);
    callbacks.getSettings.mockReturnValue({
      model: 'active-m1',
      thinkingBudget: 'low',
      permissionMode: 'normal',
    });

    selector.renderOptions();

    const options = parentEl.querySelectorAll('.claudian-plus-model-option');
    expect(options[0].querySelector('.claudian-plus-model-provider-icon')).not.toBeNull();
    expect(options[1].querySelector('.claudian-plus-model-provider-icon')).toBeNull();
    expect(options[2].querySelector('.claudian-plus-model-provider-icon')).not.toBeNull();
  });

  it('reads active capabilities once per render rather than once per model option row', () => {
    const manyModels = Array.from({ length: 20 }, (_, i) => ({
      value: `model-${i}`,
      label: `Model ${i}`,
      group: 'GroupA',
    }));
    const uiConfig = createMockUIConfig();
    uiConfig.getModelOptions.mockReturnValue(manyModels);
    callbacks.getUIConfig.mockReturnValue(uiConfig);
    callbacks.getCapabilities.mockClear();
    uiConfig.getModelOptions.mockClear();

    selector.renderOptions();

    expect(callbacks.getCapabilities).toHaveBeenCalledTimes(1);
    expect(uiConfig.getModelOptions).toHaveBeenCalledTimes(1);
  });
});

describe('ModeSelector', () => {
  let parentEl: any;
  let callbacks: ReturnType<typeof createMockCallbacks>;
  let selector: ModeSelector;

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    callbacks = createMockCallbacks();
    selector = new ModeSelector(parentEl, callbacks);
  });

  it('should create a container with mode-selector class', () => {
    const container = parentEl.querySelector('.claudian-plus-mode-selector');
    expect(container).not.toBeNull();
  });

  it('should display the current mode label', () => {
    const label = parentEl.querySelector('.claudian-plus-mode-label');
    expect(label?.textContent).toBe('Build');
  });

  it('should call onModeChange when the toggle is clicked', async () => {
    const toggle = parentEl.querySelector('.claudian-plus-toggle-switch');
    await toggle?.dispatchEvent('click');

    expect(callbacks.onModeChange).toHaveBeenCalledWith('plan');
  });

  it('should show the active style when the configured active mode is selected', () => {
    callbacks.getSettings.mockReturnValue({
      model: 'sonnet',
      thinkingBudget: 'low',
      effortLevel: 'high',
      serviceTier: 'default',
      permissionMode: 'normal',
      selectedMode: 'build',
      enableOpus1M: false,
      enableSonnet1M: false,
    });

    const parentEl2 = createMockEl();
    new ModeSelector(parentEl2, callbacks);

    const label = parentEl2.querySelector('.claudian-plus-mode-label');
    const toggle = parentEl2.querySelector('.claudian-plus-toggle-switch');
    expect(label?.textContent).toBe('Build');
    expect(label?.hasClass('active')).toBe(true);
    expect(toggle?.hasClass('active')).toBe(true);
  });

  it('should show the inactive style when the configured inactive mode is selected', () => {
    callbacks.getSettings.mockReturnValue({
      model: 'sonnet',
      thinkingBudget: 'low',
      effortLevel: 'high',
      serviceTier: 'default',
      permissionMode: 'normal',
      selectedMode: 'plan',
      enableOpus1M: false,
      enableSonnet1M: false,
    });

    const parentEl2 = createMockEl();
    new ModeSelector(parentEl2, callbacks);

    const label = parentEl2.querySelector('.claudian-plus-mode-label');
    const toggle = parentEl2.querySelector('.claudian-plus-toggle-switch');
    expect(label?.textContent).toBe('Plan');
    expect(label?.hasClass('active')).toBe(false);
    expect(toggle?.hasClass('active')).toBe(false);
  });

  it('should hide when the provider exposes no mode selector', () => {
    const uiConfig = createMockUIConfig();
    uiConfig.getModeSelector.mockReturnValue(null);
    callbacks.getUIConfig.mockReturnValue(uiConfig);

    selector.updateDisplay();

    const container = parentEl.querySelector('.claudian-plus-mode-selector');
    expect(container?.style?.display).toBe('none');
  });
});

function stubTrackGeometry(parentEl: any, width: number): any {
  const track = parentEl.querySelector('.claudian-plus-effort-track');
  track.getBoundingClientRect = () => ({
    top: 0,
    left: 0,
    width,
    height: 30,
    right: width,
    bottom: 30,
    x: 0,
    y: 0,
    toJSON: () => {},
  });
  return track;
}

describe('ThinkingBudgetSelector', () => {
  let parentEl: any;
  let callbacks: ReturnType<typeof createMockCallbacks>;
  let selector: ThinkingBudgetSelector;

  describe('adaptive mode (Claude models)', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      parentEl = createMockEl();
      callbacks = createMockCallbacks();
      selector = new ThinkingBudgetSelector(parentEl, callbacks);
    });

    it('should create a container with thinking-selector class', () => {
      const container = parentEl.querySelector('.claudian-plus-thinking-selector');
      expect(container).not.toBeNull();
    });

    it('should show effort selector for Claude models', () => {
      const effort = parentEl.querySelector('.claudian-plus-thinking-effort');
      expect(effort).not.toBeNull();
      expect(effort?.style?.display).not.toBe('none');
    });

    it('should hide budget selector for Claude models', () => {
      const budget = parentEl.querySelector('.claudian-plus-thinking-budget');
      expect(budget?.style?.display).toBe('none');
    });

    it('should display current effort level for Claude models', () => {
      const current = parentEl.querySelector('.claudian-plus-thinking-current');
      expect(current?.textContent).toBe('High');
    });

    it('should roll the slider back when the effort write fails', async () => {
      const track = stubTrackGeometry(parentEl, 240);
      (callbacks.onEffortLevelChange as jest.Mock).mockRejectedValueOnce(new Error('write failed'));

      track.dispatchEvent('pointerdown', {
        button: 0,
        clientX: 240,
        pointerId: 1,
        preventDefault: () => {},
        stopPropagation: () => {},
      });
      track.dispatchEvent('pointerup', { clientX: 240 });
      await new Promise(resolve => setTimeout(resolve, 0));

      // The optimistic rung must not outlive a rejected write.
      expect(track.getAttribute('aria-valuenow')).toBe('2');
      expect(track.getAttribute('aria-valuetext')).toBe('High');
    });

    it('should keep the effort control alive across a re-render', () => {
      // render() clears the container, so the lazily created slider and current
      // element have to be released first or they stay bound to detached nodes.
      (selector as any).render();

      expect(parentEl.querySelector('.claudian-plus-thinking-current')).not.toBeNull();
      expect(parentEl.querySelector('.claudian-plus-effort-track')).not.toBeNull();
    });

    it('should toggle is-open class on current element click', () => {
      const current = parentEl.querySelector('.claudian-plus-thinking-current');
      const gears = parentEl.querySelector('.claudian-plus-thinking-gears');
      expect(gears?.hasClass('is-open')).toBe(false);

      current?.dispatchEvent('click');
      expect(gears?.hasClass('is-open')).toBe(true);

      current?.dispatchEvent('click');
      expect(gears?.hasClass('is-open')).toBe(false);
    });

    it('should render a slider instead of an option list', () => {
      const track = parentEl.querySelector('.claudian-plus-effort-track');
      expect(track).not.toBeNull();
      expect(track?.getAttribute('role')).toBe('slider');
      expect(track?.getAttribute('aria-valuemin')).toBe('0');
      expect(track?.getAttribute('aria-valuemax')).toBe('3');
      expect(track?.getAttribute('aria-valuenow')).toBe('2');
      expect(track?.getAttribute('aria-valuetext')).toBe('High');
      expect(parentEl.querySelector('.claudian-plus-thinking-gear')).toBeNull();
    });

    it('should label the ladder ends and current value', () => {
      const label = parentEl.querySelector('.claudian-plus-effort-label');
      const value = parentEl.querySelector('.claudian-plus-effort-value');
      const ends = parentEl.querySelectorAll('.claudian-plus-effort-end');

      expect(label?.textContent).toBe('Reasoning effort');
      expect(value?.textContent).toBe('High');
      expect(ends.map((end: any) => end.textContent)).toEqual(['Faster', 'Stronger']);
    });

    it('should commit the nearest rung on release', () => {
      const track = stubTrackGeometry(parentEl, 240);
      track.dispatchEvent('pointerdown', {
        button: 0,
        clientX: 240,
        pointerId: 1,
        preventDefault: () => {},
        stopPropagation: () => {},
      });
      track.dispatchEvent('pointerup', { clientX: 240 });

      expect(callbacks.onEffortLevelChange).toHaveBeenCalledWith('max');
    });

    it('should keep the popover open after committing', () => {
      const current = parentEl.querySelector('.claudian-plus-thinking-current');
      current?.dispatchEvent('click');
      const gears = parentEl.querySelector('.claudian-plus-thinking-gears');
      expect(gears?.hasClass('is-open')).toBe(true);

      const track = stubTrackGeometry(parentEl, 240);
      track.dispatchEvent('pointerdown', {
        button: 0,
        clientX: 0,
        pointerId: 1,
        preventDefault: () => {},
        stopPropagation: () => {},
      });
      track.dispatchEvent('pointerup', { clientX: 0 });

      expect(callbacks.onEffortLevelChange).toHaveBeenCalledWith('low');
      expect(gears?.hasClass('is-open')).toBe(true);
    });

    it('should step through rungs with the keyboard', () => {
      const track = stubTrackGeometry(parentEl, 240);
      const key = (name: string) => track.dispatchEvent('keydown', {
        key: name,
        preventDefault: () => {},
        stopPropagation: () => {},
      });

      key('ArrowRight');
      expect(callbacks.onEffortLevelChange).toHaveBeenLastCalledWith('max');

      key('Home');
      expect(callbacks.onEffortLevelChange).toHaveBeenLastCalledWith('low');

      key('End');
      expect(callbacks.onEffortLevelChange).toHaveBeenLastCalledWith('max');
    });

    it('should render solid signal bars without matrix squares across rungs', () => {
      callbacks.getSettings.mockReturnValue({
        model: 'sonnet',
        thinkingBudget: 'off',
        effortLevel: 'max',
        serviceTier: 'default',
        permissionMode: 'normal',
        enableOpus1M: false,
        enableSonnet1M: false,
      });
      stubTrackGeometry(parentEl, 224);
      selector.updateDisplay();

      const bars = parentEl.querySelectorAll('.claudian-plus-effort-bar');
      expect(bars.length).toBe(4);
      expect(bars.every((bar: any) => bar.hasClass('is-apex'))).toBe(true);
      expect(parentEl.querySelectorAll('.claudian-plus-effort-matrix-sq').length).toBe(0);
    });

    it('should adapt to a six-rung ladder and title-case ids', () => {
      const uiConfig = createMockUIConfig();
      uiConfig.isAdaptiveReasoningModel.mockReturnValue(true);
      uiConfig.getReasoningOptions.mockReturnValue([
        { value: 'minimal', label: 'minimal' },
        { value: 'low', label: 'low' },
        { value: 'medium', label: 'medium' },
        { value: 'high', label: 'high' },
        { value: 'max', label: 'max' },
        { value: 'ultra', label: 'ultra' },
      ]);
      callbacks.getUIConfig.mockReturnValue(uiConfig);
      callbacks.getSettings.mockReturnValue({
        model: 'sonnet',
        thinkingBudget: 'off',
        effortLevel: 'ultra',
        serviceTier: 'default',
        permissionMode: 'normal',
        enableOpus1M: false,
        enableSonnet1M: false,
      });

      stubTrackGeometry(parentEl, 224);
      selector.updateDisplay();

      const track = parentEl.querySelector('.claudian-plus-effort-track');
      expect(track?.getAttribute('aria-valuemax')).toBe('5');
      expect(track?.getAttribute('aria-valuetext')).toBe('Ultra');
      expect(parentEl.querySelectorAll('.claudian-plus-effort-bar').length).toBe(6);
      expect(parentEl.querySelectorAll('.claudian-plus-thinking-bar').length).toBe(6);
      expect(parentEl.querySelector('.claudian-plus-effort-value')?.textContent).toBe('Ultra');
      expect(parentEl.querySelector('.claudian-plus-thinking-current')?.textContent).toBe('Ultra');
      expect(parentEl.querySelector('.claudian-plus-effort')?.getAttribute('data-apex')).toBe('true');
    });

    it('should title-case a three-rung vendor ladder', () => {
      const uiConfig = createMockUIConfig();
      uiConfig.isAdaptiveReasoningModel.mockReturnValue(true);
      uiConfig.getReasoningOptions.mockReturnValue([
        { value: 'low', label: 'low' },
        { value: 'high', label: 'high' },
        { value: 'max', label: 'max' },
      ]);
      callbacks.getUIConfig.mockReturnValue(uiConfig);
      callbacks.getSettings.mockReturnValue({
        model: 'sonnet',
        thinkingBudget: 'off',
        effortLevel: 'max',
        serviceTier: 'default',
        permissionMode: 'normal',
        enableOpus1M: false,
        enableSonnet1M: false,
      });

      stubTrackGeometry(parentEl, 224);
      selector.updateDisplay();

      expect(parentEl.querySelector('.claudian-plus-thinking-current')?.textContent).toBe('Max');
      expect(parentEl.querySelector('.claudian-plus-effort-value')?.textContent).toBe('Max');
      expect(parentEl.querySelectorAll('.claudian-plus-effort-bar').length).toBe(3);
      expect(parentEl.querySelectorAll('.claudian-plus-thinking-bar').length).toBe(3);
    });

    it('should highlight apex color only on the strongest rung', () => {
      const root = parentEl.querySelector('.claudian-plus-effort');
      expect(root?.getAttribute('data-apex')).toBeNull();

      callbacks.getSettings.mockReturnValue({
        model: 'sonnet',
        thinkingBudget: 'off',
        effortLevel: 'max',
        serviceTier: 'default',
        permissionMode: 'normal',
        enableOpus1M: false,
        enableSonnet1M: false,
      });
      selector.updateDisplay();

      const apexRoot = parentEl.querySelector('.claudian-plus-effort');
      expect(apexRoot?.getAttribute('data-apex')).toBe('true');
      const miniBars = parentEl.querySelectorAll('.claudian-plus-thinking-bar');
      expect(miniBars.length).toBe(4);
      expect(miniBars.every((bar: any) => bar.hasClass('is-apex'))).toBe(true);
    });

    it('should cycle effort level when clicking the mini signal bars button without opening popover', async () => {
      const barsBtn = parentEl.querySelector('.claudian-plus-thinking-bars-btn');
      const gears = parentEl.querySelector('.claudian-plus-thinking-gears');
      expect(barsBtn).not.toBeNull();

      barsBtn?.dispatchEvent('click');
      await new Promise(resolve => setTimeout(resolve, 0));

      expect(callbacks.onEffortLevelChange).toHaveBeenCalledWith('max');
      expect(gears?.hasClass('is-open')).toBe(false);
    });

    it('should mark the ultra trigger', () => {
      const uiConfig = createMockUIConfig();
      uiConfig.isAdaptiveReasoningModel.mockReturnValue(true);
      uiConfig.getReasoningOptions.mockReturnValue([
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
        { value: 'ultra', label: 'Ultra' },
      ]);
      callbacks.getUIConfig.mockReturnValue(uiConfig);
      callbacks.getSettings.mockReturnValue({
        model: 'sonnet',
        thinkingBudget: 'off',
        effortLevel: 'ultra',
        serviceTier: 'default',
        permissionMode: 'normal',
        enableOpus1M: false,
        enableSonnet1M: false,
      });
      selector.updateDisplay();

      const current = parentEl.querySelector('.claudian-plus-thinking-current');
      expect(current?.textContent).toBe('Ultra');
      expect(current?.hasClass('is-ultra')).toBe(true);
    });
  });

  describe('legacy mode (custom models)', () => {
    beforeEach(() => {
      jest.clearAllMocks();
      parentEl = createMockEl();
      callbacks = createMockCallbacks({
        getSettings: jest.fn().mockReturnValue({
          model: 'custom-model',
          thinkingBudget: 'low',
          effortLevel: 'high',
          serviceTier: 'default',
          permissionMode: 'normal',
          enableOpus1M: false,
          enableSonnet1M: false,
        }),
      });
      selector = new ThinkingBudgetSelector(parentEl, callbacks);
    });

    it('should hide effort selector for custom models', () => {
      const effort = parentEl.querySelector('.claudian-plus-thinking-effort');
      expect(effort?.style?.display).toBe('none');
    });

    it('should show budget selector for custom models', () => {
      const budget = parentEl.querySelector('.claudian-plus-thinking-budget');
      expect(budget?.style?.display).not.toBe('none');
    });

    it('should display current budget label', () => {
      const current = parentEl.querySelector('.claudian-plus-thinking-current');
      expect(current?.textContent).toBe('Low');
    });

    it('should display Off when budget is off', () => {
      callbacks.getSettings.mockReturnValue({
        model: 'custom-model',
        thinkingBudget: 'off',
        serviceTier: 'default',
        permissionMode: 'normal',
        enableOpus1M: false,
        enableSonnet1M: false,
      });
      selector.updateDisplay();
      const current = parentEl.querySelector('.claudian-plus-thinking-current');
      expect(current?.textContent).toBe('Off');
    });

    it('should render budget options in reverse order', () => {
      const options = parentEl.querySelector('.claudian-plus-thinking-options');
      expect(options).not.toBeNull();
      // THINKING_BUDGETS reversed: [xhigh, high, medium, low, off]
      const gears = options?.children || [];
      expect(gears.length).toBe(5);
      expect(gears[0]?.textContent).toBe('Ultra');
      expect(gears[4]?.textContent).toBe('Off');
    });

    it('should mark current budget as selected', () => {
      const options = parentEl.querySelector('.claudian-plus-thinking-options');
      const gears = options?.children || [];
      const lowGear = gears.find((g: any) => g.textContent === 'Low');
      expect(lowGear?.hasClass('selected')).toBe(true);
    });

    it('should call onThinkingBudgetChange when gear clicked', async () => {
      const options = parentEl.querySelector('.claudian-plus-thinking-options');
      const gears = options?.children || [];
      const highGear = gears.find((g: any) => g.textContent === 'High');

      await highGear?.dispatchEvent('click', { stopPropagation: () => {} });
      expect(callbacks.onThinkingBudgetChange).toHaveBeenCalledWith('high');
    });

    it('should set title with token count for non-off budgets', () => {
      const options = parentEl.querySelector('.claudian-plus-thinking-options');
      const gears = options?.children || [];
      const highGear = gears.find((g: any) => g.textContent === 'High');
      expect(highGear?.getAttribute('title')).toContain('16,000 tokens');
    });

    it('should set title as Disabled for off budget', () => {
      const options = parentEl.querySelector('.claudian-plus-thinking-options');
      const gears = options?.children || [];
      const offGear = gears.find((g: any) => g.textContent === 'Off');
      expect(offGear?.getAttribute('title')).toBe('Disabled');
    });
  });
});

describe('PermissionToggle', () => {
  let parentEl: any;
  let callbacks: ReturnType<typeof createMockCallbacks>;

  function settingsBag(extra: Record<string, unknown> = {}) {
    return {
      model: 'sonnet',
      thinkingBudget: 'low',
      serviceTier: 'default',
      permissionMode: 'normal',
      ...extra,
    };
  }

  function render(extra: Record<string, unknown> = {}) {
    callbacks.getSettings.mockReturnValue(settingsBag(extra));
    const host = createMockEl();
    const toggle = new PermissionToggle(host, callbacks);
    return { host, toggle };
  }

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    callbacks = createMockCallbacks();
    callbacks.getSettings.mockReturnValue(settingsBag());
  });

  it('creates the selector container', () => {
    new PermissionToggle(parentEl, callbacks);
    expect(parentEl.querySelector('.claudian-plus-permission-toggle')).not.toBeNull();
  });

  it('shows the workspace label and its glyph by default', () => {
    new PermissionToggle(parentEl, callbacks);
    const label = parentEl.querySelector('.claudian-plus-permission-label');
    expect(label?.textContent).toBe('Workspace write');
    const icon = parentEl.querySelector('.claudian-plus-permission-icon') as any;
    // workspace-write paints five paths: filled shield, two rules, pencil body and tip.
    expect(icon?.children?.[0]?.children?.length).toBe(5);
  });

  it('shows the read label when the sandbox is read only', () => {
    const { host } = render({ sandboxMode: 'read' });
    expect(host.querySelector('.claudian-plus-permission-label')?.textContent).toBe('Read only');
  });

  it('marks full access so the warning ink applies', () => {
    const { host } = render({ sandboxMode: 'full' });
    expect(host.querySelector('.claudian-plus-permission-label')?.textContent).toBe('Full access');
    expect(host.querySelector('.claudian-plus-permission-toggle')?.hasClass('is-full')).toBe(true);
  });

  it('folds a legacy YOLO switch into full access', () => {
    const { host } = render({ permissionMode: 'yolo' });
    expect(host.querySelector('.claudian-plus-permission-label')?.textContent).toBe('Full access');
  });

  it('opens a three-option menu on click and marks the current one', () => {
    new PermissionToggle(parentEl, callbacks);
    parentEl.querySelector('.claudian-plus-permission-button')?.click();

    const options = parentEl.querySelectorAll('.claudian-plus-permission-option');
    expect(options.map((option: any) => option.getAttribute('data-sandbox-mode')))
      .toEqual(['read', 'workspace', 'full']);
    const checked = options.filter((option: any) => option.getAttribute('aria-checked') === 'true');
    expect(checked).toHaveLength(1);
    expect(checked[0].getAttribute('data-sandbox-mode')).toBe('workspace');
  });

  it('reports the chosen sandbox mode and closes the menu', async () => {
    new PermissionToggle(parentEl, callbacks);
    parentEl.querySelector('.claudian-plus-permission-button')?.click();

    parentEl.querySelector('[data-sandbox-mode="full"]')?.click();
    await Promise.resolve();

    expect(callbacks.onSandboxModeChange).toHaveBeenCalledWith('full');
    expect(parentEl.querySelector('.claudian-plus-permission-menu')).toBeNull();
  });

  it('keeps the PLAN label in plan mode', () => {
    const { host } = render({ permissionMode: 'plan' });
    const label = host.querySelector('.claudian-plus-permission-label');
    expect(label?.textContent).toBe('PLAN');
    expect(host.querySelector('.claudian-plus-permission-toggle')?.hasClass('plan-active')).toBe(true);
  });

  it('hides when the provider exposes no permission toggle UI', () => {
    callbacks.getUIConfig.mockReturnValue({
      ...createMockUIConfig(),
      getPermissionModeToggle: jest.fn().mockReturnValue(null),
    });
    const host = createMockEl();
    new PermissionToggle(host, callbacks);
    expect(host.querySelector('.claudian-plus-permission-toggle')?.style.display).toBe('none');
  });

  it('hides when visibility is disabled explicitly', () => {
    const host = createMockEl();
    const toggle = new PermissionToggle(host, callbacks);
    toggle.setVisible(false);
    expect(host.querySelector('.claudian-plus-permission-toggle')?.style.display).toBe('none');
  });
});

describe('ServiceTierToggle', () => {
  let parentEl: any;
  let callbacks: ReturnType<typeof createMockCallbacks>;

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    const uiConfig = createMockUIConfig();
    uiConfig.getServiceTierToggle.mockReturnValue({
      inactiveValue: 'default',
      inactiveLabel: 'Standard',
      activeValue: 'fast',
      activeLabel: 'Fast',
      description: '1.5x speed, 2x credits',
    });
    callbacks = createMockCallbacks({
      getUIConfig: jest.fn().mockReturnValue(uiConfig),
      getSettings: jest.fn().mockReturnValue({
        model: TEST_CODEX_MODEL,
        thinkingBudget: 'off',
        effortLevel: 'medium',
        serviceTier: 'default',
        permissionMode: 'normal',
      }),
    });
    new ServiceTierToggle(parentEl, callbacks);
  });

  it('shows the control when the provider exposes service tier options', () => {
    const container = parentEl.querySelector('.claudian-plus-service-tier-toggle');
    expect(container).not.toBeNull();
    expect(container?.hasClass('claudian-plus-hidden')).toBe(false);
  });

  it('renders the icon button in the inactive state when fast mode is off', () => {
    const button = parentEl.querySelector('.claudian-plus-service-tier-button');
    const icon = parentEl.querySelector('.claudian-plus-service-tier-icon');
    const container = parentEl.querySelector('.claudian-plus-service-tier-toggle');
    expect(button?.hasClass('active')).toBe(false);
    expect(icon).not.toBeNull();
    expect(container?.getAttribute('title')).toBe('Toggle on/off fast mode');
  });

  it('renders the icon button in the active state when fast mode is on', () => {
    callbacks.getSettings.mockReturnValue({
      model: TEST_CODEX_MODEL,
      thinkingBudget: 'off',
      effortLevel: 'medium',
      serviceTier: 'fast',
      permissionMode: 'normal',
    });
    const parentEl2 = createMockEl();
    new ServiceTierToggle(parentEl2, callbacks);

    const button = parentEl2.querySelector('.claudian-plus-service-tier-button');
    const container = parentEl2.querySelector('.claudian-plus-service-tier-toggle');
    expect(button?.hasClass('active')).toBe(true);
    expect(container?.getAttribute('title')).toBe('Toggle on/off fast mode');
  });

  it('toggles from Standard to Fast on click', async () => {
    const button = parentEl.querySelector('.claudian-plus-service-tier-button');
    await button?.dispatchEvent('click');
    expect(callbacks.onServiceTierChange).toHaveBeenCalledWith('fast');
  });

  it('toggles from Fast to Standard on click', async () => {
    callbacks.getSettings.mockReturnValue({
      model: TEST_CODEX_MODEL,
      thinkingBudget: 'off',
      effortLevel: 'medium',
      serviceTier: 'fast',
      permissionMode: 'normal',
    });
    const parentEl2 = createMockEl();
    new ServiceTierToggle(parentEl2, callbacks);

    const button = parentEl2.querySelector('.claudian-plus-service-tier-button');
    await button?.dispatchEvent('click');
    expect(callbacks.onServiceTierChange).toHaveBeenCalledWith('default');
  });

  it('hides the control when the provider exposes no service tier UI', () => {
    callbacks.getUIConfig.mockReturnValue({
      ...createMockUIConfig(),
      getServiceTierToggle: jest.fn().mockReturnValue(null),
    });
    const parentEl2 = createMockEl();
    new ServiceTierToggle(parentEl2, callbacks);

    const container = parentEl2.querySelector('.claudian-plus-service-tier-toggle');
    expect(container?.style.display).toBe('none');
  });
});

describe('ExternalContextSelector', () => {
  let parentEl: any;
  let selector: ExternalContextSelector;

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    selector = new ExternalContextSelector(parentEl, createMockCallbacks());
  });

  it('ignores a folder picker result after the conversation context resets', async () => {
    let resolveDialog!: (result: { canceled: boolean; filePaths: string[] }) => void;
    mockShowOpenDialog.mockReturnValue(new Promise(resolve => {
      resolveDialog = resolve;
    }));
    const onChange = jest.fn();
    selector.setOnChange(onChange);

    const selecting = (selector as any).openFolderPicker();
    selector.clearExternalContexts();
    resolveDialog({ canceled: false, filePaths: ['/external/old-conversation'] });
    await selecting;

    expect(selector.getExternalContexts()).toEqual([]);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('McpServerSelector', () => {
  let parentEl: any;
  let selector: McpServerSelector;

  function createMockMcpManager(servers: { name: string; enabled: boolean; contextSaving?: boolean }[] = []) {
    return {
      getServers: jest.fn().mockReturnValue(
        servers.map(s => ({
          name: s.name,
          enabled: s.enabled,
          contextSaving: s.contextSaving ?? false,
        }))
      ),
    } as any;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    selector = new McpServerSelector(parentEl);
  });

  it('should create container with mcp-selector class', () => {
    const container = parentEl.querySelector('.claudian-plus-mcp-selector');
    expect(container).not.toBeNull();
  });

  it('should return empty set of enabled servers initially', () => {
    expect(selector.getEnabledServers().size).toBe(0);
  });

  it('should hide container when no servers configured', () => {
    selector.setMcpManager(createMockMcpManager([]));
    const container = parentEl.querySelector('.claudian-plus-mcp-selector');
    expect(container?.style.display).toBe('none');
  });

  it('should show container when servers are configured', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'test', enabled: true }]));
    const container = parentEl.querySelector('.claudian-plus-mcp-selector');
    expect(container?.hasClass('claudian-plus-hidden')).toBe(false);
  });

  it('keeps a lazy selector hidden until configured servers finish loading', async () => {
    let loaded = false;
    const manager = {
      ensureLoaded: jest.fn(async () => {
        loaded = true;
      }),
      getServers: jest.fn(() => loaded
        ? [{ name: 'lazy-server', enabled: true, contextSaving: false }]
        : []),
      isLoaded: jest.fn(() => loaded),
    } as any;

    selector.setMcpManager(manager);
    const container = parentEl.querySelector('.claudian-plus-mcp-selector');

    expect(container?.hasClass('claudian-plus-hidden')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(manager.ensureLoaded).toHaveBeenCalledTimes(1);
    expect(container?.hasClass('claudian-plus-hidden')).toBe(false);
    expect(parentEl.querySelector('.claudian-plus-mcp-selector-item')).not.toBeNull();
  });

  it('stays hidden when lazy loading finds no configured servers', async () => {
    let loaded = false;
    const manager = {
      ensureLoaded: jest.fn(async () => {
        loaded = true;
      }),
      getServers: jest.fn().mockReturnValue([]),
      isLoaded: jest.fn(() => loaded),
    } as any;

    selector.setMcpManager(manager);
    const container = parentEl.querySelector('.claudian-plus-mcp-selector');

    expect(container?.hasClass('claudian-plus-hidden')).toBe(true);
    await Promise.resolve();
    await Promise.resolve();

    expect(manager.ensureLoaded).toHaveBeenCalledTimes(1);
    expect(container?.hasClass('claudian-plus-hidden')).toBe(true);
  });

  it('should show empty message when all servers are disabled', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'test', enabled: false }]));
    const empty = parentEl.querySelector('.claudian-plus-mcp-selector-empty');
    expect(empty?.textContent).toBe('All MCP servers disabled');
  });

  it('should show no servers message when no servers configured', () => {
    selector.setMcpManager(createMockMcpManager([]));
    const empty = parentEl.querySelector('.claudian-plus-mcp-selector-empty');
    expect(empty?.textContent).toBe('No MCP servers configured');
  });

  it('should add mentioned servers', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    selector.addMentionedServers(new Set(['server1']));
    expect(selector.getEnabledServers().has('server1')).toBe(true);
  });

  it('should not re-render when adding already enabled servers', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    selector.addMentionedServers(new Set(['server1']));
    const enabledBefore = selector.getEnabledServers();

    selector.addMentionedServers(new Set(['server1']));
    expect(selector.getEnabledServers()).toEqual(enabledBefore);
  });

  it('should clear all enabled servers', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
      { name: 'server2', enabled: true },
    ]));
    selector.addMentionedServers(new Set(['server1', 'server2']));
    expect(selector.getEnabledServers().size).toBe(2);

    selector.clearEnabled();
    expect(selector.getEnabledServers().size).toBe(0);
  });

  it('should set enabled servers from array', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
      { name: 'server2', enabled: true },
    ]));
    selector.setEnabledServers(['server1', 'server2']);
    expect(selector.getEnabledServers().size).toBe(2);
  });

  it('preserves persisted selections until a lazy manager finishes loading', () => {
    const manager = {
      getServers: jest.fn().mockReturnValue([]),
      isLoaded: jest.fn().mockReturnValue(false),
    } as any;

    selector.setMcpManager(manager);
    selector.setEnabledServers(['server1']);

    expect(selector.getEnabledServers()).toEqual(new Set(['server1']));
  });

  it('should prune enabled servers that no longer exist in manager', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
      { name: 'server2', enabled: true },
    ]));
    selector.setEnabledServers(['server1', 'server2']);

    // Now update manager to only have server1
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    expect(selector.getEnabledServers().has('server1')).toBe(true);
    expect(selector.getEnabledServers().has('server2')).toBe(false);
  });

  it('should invoke onChange callback when pruning removes servers', () => {
    const onChange = jest.fn();
    selector.setOnChange(onChange);

    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
      { name: 'server2', enabled: true },
    ]));
    selector.setEnabledServers(['server1', 'server2']);
    onChange.mockClear();

    // Prune by removing server2
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    expect(onChange).toHaveBeenCalled();
  });

  it('should show badge when more than 1 server enabled', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
      { name: 'server2', enabled: true },
    ]));
    selector.setEnabledServers(['server1', 'server2']);
    selector.updateDisplay();

    const badge = parentEl.querySelector('.claudian-plus-mcp-selector-badge');
    expect(badge?.hasClass('visible')).toBe(true);
    expect(badge?.textContent).toBe('2');
  });

  it('should not show badge when only 1 server enabled', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    selector.setEnabledServers(['server1']);
    selector.updateDisplay();

    const badge = parentEl.querySelector('.claudian-plus-mcp-selector-badge');
    expect(badge?.hasClass('visible')).toBe(false);
  });

  it('should add active class to icon when servers are enabled', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    selector.setEnabledServers(['server1']);
    selector.updateDisplay();

    const icon = parentEl.querySelector('.claudian-plus-mcp-selector-icon');
    expect(icon?.hasClass('active')).toBe(true);
  });

  it('should remove active class from icon when no servers enabled', () => {
    selector.setMcpManager(createMockMcpManager([{ name: 'server1', enabled: true }]));
    selector.clearEnabled();
    selector.updateDisplay();

    const icon = parentEl.querySelector('.claudian-plus-mcp-selector-icon');
    expect(icon?.hasClass('active')).toBe(false);
  });

  it('should handle null mcpManager', () => {
    selector.setMcpManager(null);
    expect(selector.getEnabledServers().size).toBe(0);
  });
});

describe('ContextUsageMeter', () => {
  let parentEl: any;
  let meter: ContextUsageMeter;

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    meter = new ContextUsageMeter(parentEl);
  });

  it('should create a container with context-meter class', () => {
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container).not.toBeNull();
  });

  it('should be hidden initially', () => {
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container?.style.display).toBe('none');
  });

  it('should remain hidden when update called with null', () => {
    meter.update(null);
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container?.style.display).toBe('none');
  });

  it('should remain hidden when contextTokens is 0', () => {
    meter.update(makeUsage({ contextTokens: 0, contextWindow: 200000, percentage: 0 }));
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container?.style.display).toBe('none');
  });

  it('should become visible when contextTokens > 0', () => {
    meter.update(makeUsage({ contextTokens: 50000, contextWindow: 200000, percentage: 25 }));
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container?.style.display).toBe('flex');
  });

  it('should display percentage', () => {
    meter.update(makeUsage({ contextTokens: 50000, contextWindow: 200000, percentage: 25 }));
    const percent = parentEl.querySelector('.claudian-plus-context-meter-percent');
    expect(percent?.textContent).toBe('25%');
  });

  it('should add warning class when usage > 80%', () => {
    meter.update(makeUsage({ contextTokens: 170000, contextWindow: 200000, percentage: 85 }));
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container?.hasClass('warning')).toBe(true);
  });

  it('should remove warning class when usage drops below 80%', () => {
    meter.update(makeUsage({ contextTokens: 170000, contextWindow: 200000, percentage: 85 }));
    meter.update(makeUsage({ contextTokens: 50000, contextWindow: 200000, percentage: 25 }));
    const container = parentEl.querySelector('.claudian-plus-context-meter');
    expect(container?.hasClass('warning')).toBe(false);
  });

  it('agrees with the capacity slider about the window', () => {
    const localParent = createMockEl();
    const localMeter = new ContextUsageMeter(localParent, {
      onContextWindowChange: jest.fn().mockResolvedValue(undefined),
      getContextWindow: () => 300_000,
      hasOverride: () => true,
    });
    // The provider reports its own authoritative window; the selector says 300K.
    localMeter.update(makeUsage({ contextTokens: 150_000, contextWindow: 1_000_000, percentage: 15 }));
    localParent.querySelector('.claudian-plus-context-meter-button')?.click();

    const card = localParent.querySelector('.claudian-plus-context-card');
    expect(card?.querySelector('.claudian-plus-context-card-amount')?.textContent).toBe('~150K / 300K');
    expect(card?.querySelector('.claudian-plus-context-card-percent')?.textContent).toBe('50%');
  });
  describe('usage block in the capacity popover', () => {
    function openPopover(usage: ReturnType<typeof makeUsage> | null, window = 1_000_000) {
      const localParent = createMockEl();
      const localMeter = new ContextUsageMeter(localParent, {
        onContextWindowChange: jest.fn().mockResolvedValue(undefined),
        getContextWindow: () => window,
        hasOverride: () => false,
      });
      if (usage) localMeter.update(usage);
      localParent.querySelector('.claudian-plus-context-meter-button')?.click();
      return localParent;
    }

    it('renders the percent, the budget and the used/free split', () => {
      const localParent = openPopover(makeUsage({ contextTokens: 656000, contextWindow: 1000000, percentage: 63 }));

      const card = localParent.querySelector('.claudian-plus-context-card');
      expect(card).not.toBeNull();
      // 656K of 1M is 66%; the card derives it, so a stale provider percentage cannot drift.
      expect(card?.querySelector('.claudian-plus-context-card-amount')?.textContent).toBe('~656K / 1M');
      const values = card?.querySelectorAll('.claudian-plus-context-card-value') ?? [];
      expect(values.map((value: any) => value.textContent)).toEqual(['~656K', '~344K']);
    });

    it('adds the compaction hint only above 80%', () => {
      const localParent = openPopover(makeUsage({ contextTokens: 170000, contextWindow: 200000, percentage: 85 }), 200_000);

      expect(localParent.querySelector('.claudian-plus-context-card-hint')).not.toBeNull();
    });

    it('explains when the provider reports no usage', () => {
      const localParent = openPopover(null);

      expect(localParent.querySelector('.claudian-plus-context-card-unavailable')).not.toBeNull();
      expect(localParent.querySelector('.claudian-plus-context-card-bar')).toBeNull();
    });
  });
});

describe('ContextUsageMeter capacity selector', () => {
  const CAPACITY_OPTIONS = [300_000, 600_000, 1_000_000];

  function createMeter(activeWindow = 200_000, hasOverride = true) {
    const parentEl = createMockEl();
    const onContextWindowChange = jest.fn().mockResolvedValue(undefined);
    const meter = new ContextUsageMeter(parentEl, {
      onContextWindowChange,
      getContextWindow: () => activeWindow,
      hasOverride: () => hasOverride,
    });
    return { parentEl, meter, onContextWindowChange };
  }

  function openMenu(parentEl: any) {
    const button = parentEl.querySelector('.claudian-plus-context-meter-button');
    expect(button).not.toBeNull();
    button!.click();
  }

  function capacityOptions(parentEl: any) {
    return parentEl.querySelectorAll('.claudian-plus-context-capacity-option');
  }

  function activeCapacityIndex(parentEl: any): number {
    const options = capacityOptions(parentEl);
    return options.findIndex((opt: any) => opt.getAttribute('aria-checked') === 'true');
  }

  async function pickOption(parentEl: any, index: number) {
    const options = capacityOptions(parentEl);
    expect(options[index]).toBeDefined();
    options[index]!.dispatchEvent({ type: 'click', stopPropagation: () => {} });
    await Promise.resolve();
  }

  it('exposes the meter as a button that opens a capacity menu', () => {
    const { parentEl } = createMeter();
    expect(parentEl.querySelector('.claudian-plus-context-meter-button')).not.toBeNull();
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();

    openMenu(parentEl);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).not.toBeNull();
  });

  it('renders provider default and every preset as segmented radio options', () => {
    const { parentEl } = createMeter(1_000_000);
    openMenu(parentEl);

    const options = capacityOptions(parentEl);
    expect(options).toHaveLength(CAPACITY_OPTIONS.length + 1);
    expect(activeCapacityIndex(parentEl)).toBe(CAPACITY_OPTIONS.length);
    expect(parentEl.querySelector('.claudian-plus-context-capacity-value')?.textContent).toBe('1M');
  });

  it('the first option clears the pin', async () => {
    const { parentEl, onContextWindowChange } = createMeter(300_000);
    openMenu(parentEl);

    await pickOption(parentEl, 0);

    expect(onContextWindowChange).toHaveBeenCalledWith(null);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();
  });

  it('selects the default option when nothing is pinned', () => {
    const { parentEl } = createMeter(1_000_000, false);
    openMenu(parentEl);

    expect(activeCapacityIndex(parentEl)).toBe(0);
  });

  it('closes the menu when clicking outside the meter', () => {
    const { parentEl, meter } = createMeter();
    // The meter registers its dismissal listener on the container's own
    // document; give it a stub so the wiring is observable without jsdom.
    const listeners = new Set<(event: { target: unknown }) => void>();
    (meter as any).container.ownerDocument = {
      addEventListener: (_event: string, handler: (event: { target: unknown }) => void) => {
        listeners.add(handler);
      },
      removeEventListener: (_event: string, handler: (event: { target: unknown }) => void) => {
        listeners.delete(handler);
      },
    };

    openMenu(parentEl);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).not.toBeNull();
    expect(listeners.size).toBe(1);

    const handler = Array.from(listeners)[0];
    handler({ target: createMockEl() });

    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();
    // Leaving a document-level listener behind would leak across tab switches.
    expect(listeners.size).toBe(0);
  });

  it('exposes menu semantics on the trigger and the menu', () => {
    const { parentEl } = createMeter();
    const button = parentEl.querySelector('.claudian-plus-context-meter-button');
    expect(button!.getAttribute('aria-haspopup')).toBe('menu');
    expect(button!.getAttribute('aria-expanded')).toBe('false');

    openMenu(parentEl);

    expect(button!.getAttribute('aria-expanded')).toBe('true');
    const menu = parentEl.querySelector('.claudian-plus-context-meter-menu');
    expect(menu!.getAttribute('role')).toBe('menu');
    const radiogroup = parentEl.querySelector('.claudian-plus-context-capacity-segmented');
    expect(radiogroup!.getAttribute('role')).toBe('radiogroup');
  });

  it('reports the chosen capacity and closes the menu', async () => {
    const { parentEl, onContextWindowChange } = createMeter();
    openMenu(parentEl);

    await pickOption(parentEl, 2);

    expect(onContextWindowChange).toHaveBeenCalledWith(600_000);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();
  });

  it('supports arrow-key selection across segmented options', async () => {
    const { parentEl, onContextWindowChange } = createMeter(300_000);
    openMenu(parentEl);

    const options = capacityOptions(parentEl);
    options[1]!.dispatchEvent({
      type: 'keydown',
      key: 'ArrowRight',
      preventDefault: () => {},
      stopPropagation: () => {},
    });
    await Promise.resolve();

    expect(onContextWindowChange).toHaveBeenCalledWith(600_000);
  });

  it('highlights the pinned option and labels it', () => {
    const { parentEl } = createMeter(300_000);
    openMenu(parentEl);

    expect(activeCapacityIndex(parentEl)).toBe(1);
    expect(parentEl.querySelector('.claudian-plus-context-capacity-value')?.textContent).toBe('300K');
  });
  it('falls back to the default option when the window is not a preset', () => {
    const { parentEl } = createMeter(200_000);
    openMenu(parentEl);

    expect(activeCapacityIndex(parentEl)).toBe(0);
  });

  it('stays usable when no usage has arrived yet', () => {
    const { parentEl } = createMeter();
    openMenu(parentEl);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).not.toBeNull();
  });

  it('becomes a read-only gauge when the model has no tunable window', () => {
    const { parentEl, meter } = createMeter();
    meter.setSelectable(false);

    openMenu(parentEl);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();
    expect(meter).toBeDefined();
  });

  it('restores the menu once selectable again', () => {
    const { parentEl, meter } = createMeter();
    meter.setSelectable(false);
    meter.setSelectable(true);

    openMenu(parentEl);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).not.toBeNull();
  });

  it('closes an open menu when it becomes read-only', () => {
    const { parentEl, meter } = createMeter();
    openMenu(parentEl);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).not.toBeNull();

    meter.setSelectable(false);
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();
  });

  it('is read-only when constructed without callbacks', () => {
    const parentEl = createMockEl();
    new ContextUsageMeter(parentEl);
    const button = parentEl.querySelector('.claudian-plus-context-meter-button');
    button!.click();
    expect(parentEl.querySelector('.claudian-plus-context-meter-menu')).toBeNull();
  });
});

describe('McpServerSelector - toggle and badges', () => {
  let parentEl: any;
  let selector: McpServerSelector;

  function createMockMcpManager(servers: { name: string; enabled: boolean; contextSaving?: boolean }[] = []) {
    return {
      getServers: jest.fn().mockReturnValue(
        servers.map(s => ({
          name: s.name,
          enabled: s.enabled,
          contextSaving: s.contextSaving ?? false,
        }))
      ),
    } as any;
  }

  beforeEach(() => {
    jest.clearAllMocks();
    parentEl = createMockEl();
    selector = new McpServerSelector(parentEl);
  });

  it('should render context-saving badge for servers with contextSaving', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true, contextSaving: true },
    ]));

    const csBadge = parentEl.querySelector('.claudian-plus-mcp-selector-cs-badge');
    expect(csBadge).not.toBeNull();
    expect(csBadge?.textContent).toBe('@');
  });

  it('should not render context-saving badge for servers without contextSaving', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true, contextSaving: false },
    ]));

    const csBadge = parentEl.querySelector('.claudian-plus-mcp-selector-cs-badge');
    expect(csBadge).toBeNull();
  });

  it('should toggle server on mousedown and update display', () => {
    const onChange = jest.fn();
    selector.setOnChange(onChange);

    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
    ]));

    // Find the server item and trigger mousedown
    const item = parentEl.querySelector('.claudian-plus-mcp-selector-item');
    expect(item).not.toBeNull();

    // Simulate mousedown to enable
    const mousedownHandlers = item._eventListeners?.get('mousedown');
    expect(mousedownHandlers).toBeDefined();
    mousedownHandlers![0]({ preventDefault: jest.fn(), stopPropagation: jest.fn() });

    expect(selector.getEnabledServers().has('server1')).toBe(true);
    expect(onChange).toHaveBeenCalled();

    // Toggle again to disable
    onChange.mockClear();
    mousedownHandlers![0]({ preventDefault: jest.fn(), stopPropagation: jest.fn() });

    expect(selector.getEnabledServers().has('server1')).toBe(false);
    expect(onChange).toHaveBeenCalled();
  });

  it('should re-render dropdown on mouseenter', () => {
    selector.setMcpManager(createMockMcpManager([
      { name: 'server1', enabled: true },
    ]));

    // Get container and trigger mouseenter
    const container = parentEl.querySelector('.claudian-plus-mcp-selector');
    const mouseenterHandlers = container?._eventListeners?.get('mouseenter');
    expect(mouseenterHandlers).toBeDefined();

    // Should not throw
    expect(() => mouseenterHandlers![0]()).not.toThrow();
  });
});

describe('createInputToolbar', () => {
  it('should return all toolbar components', () => {
    const parentEl = createMockEl();
    const callbacks = createMockCallbacks();
    const toolbar = createInputToolbar(parentEl, callbacks);

    expect(toolbar.modelSelector).toBeInstanceOf(ModelSelector);
    expect(toolbar.modeSelector).toBeInstanceOf(ModeSelector);
    expect(toolbar.thinkingBudgetSelector).toBeInstanceOf(ThinkingBudgetSelector);
    expect(toolbar.contextUsageMeter).toBeInstanceOf(ContextUsageMeter);
    expect(toolbar.mcpServerSelector).toBeInstanceOf(McpServerSelector);
    expect(toolbar.permissionToggle).toBeInstanceOf(PermissionToggle);
    expect(toolbar.serviceTierToggle).toBeInstanceOf(ServiceTierToggle);
    expect(toolbar.sessionConfigPopover).toBeInstanceOf(SessionConfigPopover);
    expect(toolbar.interruptButton).toBeInstanceOf(InterruptButton);
  });

  it('exposes high-frequency controls inline and folds secondary controls into the headerless session config popover', () => {
    const parentEl = createMockEl();
    const callbacks = createMockCallbacks();

    createInputToolbar(parentEl, callbacks);

    const modelIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-model-selector'));
    const thinkingIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-thinking-selector'));
    const contextIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-context-meter'));
    const configIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-session-config'));
    const permissionIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-permission-toggle'));
    const sendIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-send-btn-wrapper'));
    const interruptIndex = parentEl.children.findIndex((child: any) => child.hasClass('claudian-plus-interrupt-btn-wrapper'));

    expect(modelIndex).toBe(0);
    expect(thinkingIndex).toBe(1);
    expect(contextIndex).toBe(2);
    expect(configIndex).toBe(3);
    expect(permissionIndex).toBe(4);
    expect(sendIndex).toBe(5);
    expect(interruptIndex).toBe(6);
    expect(parentEl.children).toHaveLength(7);

    const panel = parentEl.querySelector('.claudian-plus-session-config-panel');
    expect(panel).not.toBeNull();
    expect(panel?.querySelector('.claudian-plus-session-config-header')).toBeNull();
    expect(panel?.querySelector('.claudian-plus-thinking-selector')).toBeNull();
    expect(panel?.querySelector('.claudian-plus-context-meter')).toBeNull();
    expect(panel?.querySelector('.claudian-plus-mode-selector')).not.toBeNull();
    expect(panel?.querySelector('.claudian-plus-service-tier-toggle')).not.toBeNull();
    expect(panel?.querySelector('.claudian-plus-external-context-selector')).not.toBeNull();
    expect(panel?.querySelector('.claudian-plus-mcp-selector')).not.toBeNull();
  });

  describe('SessionConfigPopover', () => {
    it('toggles open/close, dismisses on outside click or Escape, and updates active summary badge', () => {
      const prevDocument = (globalThis as { document?: unknown }).document;
      const docListeners = new Map<string, Set<(event: any) => void>>();
      const mockDoc = {
        addEventListener: (event: string, handler: (e: any) => void) => {
          if (!docListeners.has(event)) docListeners.set(event, new Set());
          docListeners.get(event)!.add(handler);
        },
        removeEventListener: (event: string, handler: (e: any) => void) => {
          docListeners.get(event)?.delete(handler);
        },
        dispatchEvent: (event: any) => {
          for (const handler of docListeners.get(event.type) ?? []) {
            handler(event);
          }
        },
      };
      (globalThis as { document?: unknown }).document = mockDoc;

      try {
        const parentEl = createMockEl();
        const popover = new SessionConfigPopover(parentEl);
        const row = popover.createRow('Mode');
        row.controlEl.createDiv({ cls: 'claudian-plus-mode-selector' });
        popover.syncRowVisibility();

        const btn = parentEl.querySelector('.claudian-plus-session-config-btn') as any;
        const panel = parentEl.querySelector('.claudian-plus-session-config-panel') as any;
        const badge = parentEl.querySelector('.claudian-plus-session-config-badge') as any;

        expect(popover.isOpenState()).toBe(false);
        expect(panel.hasClass('claudian-plus-hidden')).toBe(true);

        btn.click();
        expect(popover.isOpenState()).toBe(true);
        expect(panel.hasClass('claudian-plus-hidden')).toBe(false);
        expect(btn.getAttribute('aria-expanded')).toBe('true');

        // Clicking inside panel keeps popover open
        panel.dispatchEvent({ type: 'click', stopPropagation: jest.fn() });
        expect(popover.isOpenState()).toBe(true);

        // Escape closes popover
        mockDoc.dispatchEvent({ type: 'keydown', key: 'Escape', stopPropagation: jest.fn() });
        expect(popover.isOpenState()).toBe(false);
        expect(panel.hasClass('claudian-plus-hidden')).toBe(true);

        // Outside click closes after reopen
        popover.open();
        expect(popover.isOpenState()).toBe(true);
        mockDoc.dispatchEvent({ type: 'click', target: createMockEl() });
        expect(popover.isOpenState()).toBe(false);

        // Summary badge
        popover.updateSummary(2);
        expect(btn.hasClass('is-active')).toBe(true);
        expect(badge.hasClass('claudian-plus-hidden')).toBe(false);
        expect(badge.textContent).toBe('2');

        popover.updateSummary(0);
        expect(btn.hasClass('is-active')).toBe(false);
        expect(badge.hasClass('claudian-plus-hidden')).toBe(true);

        popover.destroy();
      } finally {
        (globalThis as { document?: unknown }).document = prevDocument;
      }
    });

    it('closes sessionConfigPopover when modelSelector opens', () => {
      const parentEl = createMockEl();
      const toolbar = createInputToolbar(parentEl, createMockCallbacks());

      toolbar.sessionConfigPopover.open();
      expect(toolbar.sessionConfigPopover.isOpenState()).toBe(true);

      toolbar.modelSelector.open();
      expect(toolbar.sessionConfigPopover.isOpenState()).toBe(false);
    });
  });

  describe('SendButton', () => {
    it('stays hidden when no onSend callback is provided', () => {
      const parentEl = createMockEl();
      const callbacks = createMockCallbacks();

      createInputToolbar(parentEl, callbacks);
      const wrapper = parentEl.querySelector('.claudian-plus-send-btn-wrapper');
      expect(wrapper).not.toBeNull();
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(true);
    });

    it('toggles ready state, dispatches click only when ready, and hides while streaming', () => {
      const parentEl = createMockEl();
      let ready = false;
      let streaming = false;
      const onSend = jest.fn();
      const toolbar = createInputToolbar(parentEl, {
        ...createMockCallbacks(),
        onSend,
        canSend: () => ready,
        isStreaming: () => streaming,
      });

      const wrapper = parentEl.querySelector('.claudian-plus-send-btn-wrapper');
      const button = parentEl.querySelector('.claudian-plus-send-btn') as any;
      const icon = button.querySelector('.claudian-plus-send-icon');
      expect(icon).not.toBeNull();
      expect(icon?.querySelector('polygon')?.getAttribute('points')).toBe('22 2 15 22 11 13 2 9 22 2');
      expect(icon?.querySelector('line')).not.toBeNull();
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(false);
      expect(button.hasClass('is-ready')).toBe(false);
      expect(button.disabled).toBe(true);

      button.click();
      expect(onSend).not.toHaveBeenCalled();

      ready = true;
      toolbar.sendButton.updateDisplay();
      expect(button.hasClass('is-ready')).toBe(true);
      expect(button.disabled).toBe(false);

      button.click();
      expect(onSend).toHaveBeenCalledTimes(1);

      streaming = true;
      toolbar.sendButton.updateDisplay(true);
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(true);

      button.click();
      expect(onSend).toHaveBeenCalledTimes(1);

      toolbar.sendButton.destroy();
      expect(parentEl.querySelector('.claudian-plus-send-btn-wrapper')).toBeNull();
    });
  });

  describe('ContextUsageMeter low usage dimming', () => {
    it('applies is-low at <=5% or empty usage and removes it for higher percentages', () => {
      const parentEl = createMockEl();
      const toolbar = createInputToolbar(parentEl, createMockCallbacks());

      const meterEl = parentEl.querySelector('.claudian-plus-context-meter');
      expect(meterEl).not.toBeNull();

      toolbar.contextUsageMeter?.update({
        inputTokens: 0,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        contextTokens: 0,
        contextWindow: 200000,
        percentage: 0,
      });
      expect(meterEl?.hasClass('is-low')).toBe(true);

      toolbar.contextUsageMeter?.update({
        inputTokens: 1000,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        contextTokens: 1000,
        contextWindow: 200000,
        percentage: 0,
      });
      expect(meterEl?.hasClass('is-low')).toBe(true);

      toolbar.contextUsageMeter?.update({
        inputTokens: 50000,
        cacheCreationInputTokens: 0,
        cacheReadInputTokens: 0,
        contextTokens: 50000,
        contextWindow: 200000,
        percentage: 25,
      });
      expect(meterEl?.hasClass('is-low')).toBe(false);
    });
  });

  it('should close thinkingBudgetSelector when modelSelector opens and vice-versa', () => {
    const parentEl = createMockEl();
    const callbacks = createMockCallbacks();
    const toolbar = createInputToolbar(parentEl, callbacks);

    toolbar.thinkingBudgetSelector.open();
    expect(parentEl.querySelector('.claudian-plus-thinking-selector')?.hasClass('is-open')).toBe(true);

    toolbar.modelSelector.open();
    expect(parentEl.querySelector('.claudian-plus-thinking-selector')?.hasClass('is-open')).toBe(false);
    expect(parentEl.querySelector('.claudian-plus-model-selector')?.hasClass('is-open')).toBe(true);

    toolbar.thinkingBudgetSelector.open();
    expect(parentEl.querySelector('.claudian-plus-model-selector')?.hasClass('is-open')).toBe(false);
    expect(parentEl.querySelector('.claudian-plus-thinking-selector')?.hasClass('is-open')).toBe(true);
  });

  describe('InterruptButton', () => {
    it('should render button with stop icon and tooltip', () => {
      const parentEl = createMockEl();
      const callbacks = createMockCallbacks();
      new InterruptButton(parentEl, callbacks);

      const btn = parentEl.querySelector('.claudian-plus-interrupt-btn');
      expect(btn).toBeTruthy();
      expect(btn?.getAttribute('type')).toBe('button');
      expect(btn?.getAttribute('title')).toBe('Stop generation (Esc)');
      const icon = parentEl.querySelector('.claudian-plus-interrupt-icon');
      expect(icon).toBeTruthy();
      expect(icon?.getAttribute('fill')).toBe('none');
      expect(icon?.getAttribute('stroke')).toBe('currentColor');
      expect(icon?.getAttribute('stroke-width')).toBe('2');
      expect(icon?.querySelector('rect')?.getAttribute('width')).toBe('14');
    });

    it('should call onInterrupt when clicked', () => {
      const parentEl = createMockEl();
      const callbacks = createMockCallbacks();
      new InterruptButton(parentEl, callbacks);

      const btn = parentEl.querySelector('.claudian-plus-interrupt-btn');
      const preventDefault = jest.fn();
      const stopPropagation = jest.fn();
      btn?.dispatchEvent({ type: 'click', preventDefault, stopPropagation });
      expect(preventDefault).toHaveBeenCalled();
      expect(stopPropagation).toHaveBeenCalled();
      expect(callbacks.onInterrupt).toHaveBeenCalled();
    });

    it('should toggle visibility with setVisible and updateDisplay', () => {
      const parentEl = createMockEl();
      let isStreaming = false;
      const callbacks = {
        ...createMockCallbacks(),
        isStreaming: () => isStreaming,
      };
      const btn = new InterruptButton(parentEl, callbacks);

      const wrapper = parentEl.querySelector('.claudian-plus-interrupt-btn-wrapper');
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(true);

      btn.setVisible(true);
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(false);

      btn.setVisible(false);
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(true);

      isStreaming = true;
      btn.updateDisplay();
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(false);

      isStreaming = false;
      btn.updateDisplay();
      expect(wrapper?.hasClass('claudian-plus-hidden')).toBe(true);
    });
  });
});

