import '@/providers';

import type * as mockElementModule from '@test/helpers/mockElement';
import { createMockEl, type MockElement } from '@test/helpers/mockElement';
import type { App, Plugin } from 'obsidian';

const capturedSettings: MockCapturedSetting[] = [];

interface MockCapturedDropdown {
  options: Array<{ value: string; label: string }>;
  value: string;
  selectEl: { replaceChildren: () => void };
  onChangeCb?: (value: string) => void | Promise<void>;
}

interface MockCapturedToggle {
  value: boolean;
  onChangeCb?: (value: boolean) => void | Promise<void>;
}

interface MockCapturedText {
  value: string;
  inputEl: MockElement;
  onChangeCb?: (value: string) => void | Promise<void>;
}

interface MockCapturedSlider {
  value: number;
  onChangeCb?: (value: number) => void | Promise<void>;
}

interface MockCapturedSetting {
  name: string;
  desc: string;
  settingEl: MockElement;
  controlEl: MockElement;
  dropdowns: MockCapturedDropdown[];
  toggles: MockCapturedToggle[];
  texts: MockCapturedText[];
  sliders: MockCapturedSlider[];
}

jest.mock('obsidian', () => {
  const actual = jest.requireActual('obsidian');
  const { createMockEl: makeEl } = jest.requireActual<typeof mockElementModule>('@test/helpers/mockElement');

  class MockSetting {
    public name = '';
    public desc = '';
    public settingEl: MockElement = makeEl('div');
    public controlEl: MockElement;
    public dropdowns: MockCapturedDropdown[] = [];
    public toggles: MockCapturedToggle[] = [];
    public texts: MockCapturedText[] = [];
    public sliders: MockCapturedSlider[] = [];

    constructor(container: MockElement) {
      if (container && typeof container.appendChild === 'function') {
        container.appendChild(this.settingEl);
      }
      this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
      capturedSettings.push(this as unknown as MockCapturedSetting);
    }

    setName(name: string) {
      this.name = name;
      return this;
    }

    setDesc(desc: string) {
      this.desc = desc;
      return this;
    }

    setHeading() {
      return this;
    }

    setClass(cls: string) {
      this.settingEl.addClass(cls);
      return this;
    }

    addDropdown(cb: (dropdown: any) => void) {
      const record: MockCapturedDropdown = {
        options: [],
        value: '',
        selectEl: { replaceChildren: () => { record.options = []; } },
      };
      const api = {
        selectEl: record.selectEl,
        addOption(value: string, label: string) {
          record.options.push({ value, label });
          return this;
        },
        setValue(value: string) {
          record.value = value;
          return this;
        },
        onChange(fn: (value: string) => void | Promise<void>) {
          record.onChangeCb = fn;
          return this;
        },
      };
      this.dropdowns.push(record);
      cb(api);
      return this;
    }

    addToggle(cb: (toggle: any) => void) {
      const record: MockCapturedToggle = { value: false };
      const api = {
        setValue(value: boolean) {
          record.value = value;
          return this;
        },
        onChange(fn: (value: boolean) => void | Promise<void>) {
          record.onChangeCb = fn;
          return this;
        },
      };
      this.toggles.push(record);
      cb(api);
      return this;
    }

    addText(cb: (text: any) => void) {
      const inputEl = makeEl('input');
      const record: MockCapturedText = { value: '', inputEl };
      const api = {
        inputEl,
        setPlaceholder() {
          return this;
        },
        setValue(value: string) {
          record.value = value;
          inputEl.value = value;
          return this;
        },
        onChange(fn: (value: string) => void | Promise<void>) {
          record.onChangeCb = fn;
          return this;
        },
      };
      this.texts.push(record);
      cb(api);
      return this;
    }

    addTextArea(cb: (text: any) => void) {
      return this.addText(cb);
    }

    addSlider(cb: (slider: any) => void) {
      const record: MockCapturedSlider = { value: 0 };
      const api = {
        setLimits() {
          return this;
        },
        setDynamicTooltip() {
          return this;
        },
        setValue(value: number) {
          record.value = value;
          return this;
        },
        onChange(fn: (value: number) => void | Promise<void>) {
          record.onChangeCb = fn;
          return this;
        },
      };
      this.sliders.push(record);
      cb(api);
      return this;
    }

    addButton(cb: (btn: any) => void) {
      const api = {
        setButtonText() { return this; },
        setCta() { return this; },
        setWarning() { return this; },
        onClick() { return this; },
      };
      cb(api);
      return this;
    }
  }

  return {
    ...actual,
    Setting: MockSetting,
  };
});

import { ProviderWorkspaceRegistry } from '@/core/providers/ProviderWorkspaceRegistry';
import * as ApprovalManager from '@/core/security/ApprovalManager';
import type { FeatureHost } from '@/features/FeatureHost';
import { ClaudianPlusSettingTab } from '@/features/settings/ClaudianPlusSettings';

function createMockPlugin(app: App): FeatureHost & Plugin {
  const settings: Record<string, any> = {
    chatHomeView: 'chat',
    activeProvider: 'codex',
    defaultChatProviderId: '',
    settingsProvider: 'codex',
    selectedModel: 'gpt-5-turbo',
    maxTabs: 3,
    messagesPaddingLeft: 0,
    messagesPaddingRight: 0,
    systemPrompt: '',
    userName: 'Alice',
    thinkingBudget: 0,
    enablePromptEnhancement: false,
    useAutoScroll: true,
    expandFileEditsByDefault: false,
    enableAutoTitleGeneration: false,
    titleGenerationModel: '',
    permissionMode: 'normal',
    excludedTags: [],
    mediaFolder: '',
    environmentVariables: '',
    envSnippets: [],
    keyboardNavigation: {
      scrollUpKey: 'k',
      scrollDownKey: 'j',
      focusInputKey: 'i',
    },
    locale: 'en',
    settingsLastCategory: 'general',
    codexEnabled: true,
    claudeEnabled: true,
    hiddenProviderCommands: {},
    customContextLimits: {},
    customModelAliases: {},
  };

  return {
    app,
    manifest: { id: 'claudian-plus', version: '3.0.0' },
    settings,
    providerHost: {
      app,
      settings,
      mutateSettings: jest.fn(async (mutator) => {
        await mutator(settings);
      }),
      getActiveEnvironmentVariables: jest.fn().mockReturnValue(''),
      getEnvironmentVariablesForScope: jest.fn().mockReturnValue(''),
      recycleProviderRuntimes: jest.fn().mockResolvedValue(undefined),
    },
    mutateSettings: jest.fn(async (mutator) => {
      await mutator(settings);
    }),
    getAllViews: jest.fn().mockReturnValue([]),
    getView: jest.fn().mockReturnValue(null),
    getActiveEnvironmentVariables: jest.fn().mockReturnValue(''),
    getAgentSkillRepository: jest.fn().mockReturnValue({
      list: jest.fn().mockResolvedValue({ skills: [], diagnostics: [] }),
    }),
    notifyAgentSkillsChanged: jest.fn(),
  } as unknown as FeatureHost & Plugin;
}

function findCapturedSetting(nameSubstring: string): MockCapturedSetting | undefined {
  for (let i = capturedSettings.length - 1; i >= 0; i--) {
    if (capturedSettings[i].name.includes(nameSubstring)) {
      return capturedSettings[i];
    }
  }
  return undefined;
}

describe('ClaudianPlusSettingTab performance and bug fixes', () => {
  let app: App;
  let plugin: FeatureHost & Plugin;
  let tab: ClaudianPlusSettingTab;

  beforeEach(() => {
    capturedSettings.length = 0;
    jest.useFakeTimers();
    app = {
      vault: {
        adapter: { basePath: '' },
      },
      workspace: {},
    } as unknown as App;
    plugin = createMockPlugin(app);
    tab = new ClaudianPlusSettingTab(app, plugin);
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('does not call mutateSettings on category clicks and persists settingsLastCategory on hide', () => {
    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });

    tab.display();
    (plugin.mutateSettings as jest.Mock).mockClear();

    tab.selectCategory('appearance');
    tab.selectCategory('workspace');

    expect(plugin.settings.settingsLastCategory).toBe('workspace');
    expect(plugin.mutateSettings).not.toHaveBeenCalled();

    tab.hide();
    expect(plugin.mutateSettings).toHaveBeenCalledTimes(1);
    expect(plugin.settings.settingsLastCategory).toBe('workspace');
  });

  it('binds Providers overview Default Provider dropdown to defaultChatProviderId instead of settingsProvider', async () => {
    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });
    plugin.settings.settingsLastCategory = 'providers';
    plugin.settings.settingsProvider = 'codex';
    plugin.settings.defaultChatProviderId = 'claude';

    tab.display();

    const defaultProvider = findCapturedSetting('Default Provider');
    expect(defaultProvider).toBeDefined();
    const dropdown = defaultProvider!.dropdowns[0];
    expect(dropdown.value).toBe('claude');
    expect(dropdown.options[0].value).toBe('');
    expect(dropdown.options.map((opt) => opt.value)).not.toContain('auto');

    await dropdown.onChangeCb?.('');

    expect(plugin.settings.defaultChatProviderId).toBe('');
    expect(plugin.settings.settingsProvider).toBe('codex');
  });

  it('indexes all categories immediately without duplicates and highlights live DOM elements across categories', () => {
    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });

    tab.display();

    // Navigate away and back to ensure searchEntries do not accumulate duplicates
    tab.selectCategory('appearance');
    tab.selectCategory('general');
    tab.selectCategory('appearance');

    const searchInput = container.querySelector('.claudian-plus-settings-search-input') as unknown as HTMLInputElement;
    expect(searchInput).not.toBeNull();

    // Search for a General setting while currently on Appearance
    searchInput.value = 'Custom system prompt';
    (searchInput as unknown as MockElement).dispatchEvent('input');

    const resultRows = container.querySelectorAll('.claudian-plus-settings-search-result-item');
    const promptRows = resultRows.filter((row: MockElement) =>
      row.querySelector('.claudian-plus-settings-search-result-name')?.textContent?.includes('Custom system prompt'),
    );
    expect(promptRows).toHaveLength(1);

    // Click result -> should switch to general and flash the freshly rendered DOM element inside contentPaneEl
    promptRows[0].click();
    jest.advanceTimersByTime(60);

    const contentPane = container.querySelector('.claudian-plus-settings-content-pane');
    const liveTarget = contentPane?.querySelector('[data-setting-key="system-prompt"]') ?? null;
    expect(liveTarget).not.toBeNull();
    expect(liveTarget?.hasClass('claudian-plus-settings-highlight-flash')).toBe(true);
  });

  it('disposes WorkspaceResourcesSettings when switching away from agents-skills', () => {
    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });
    const coordinator = (tab as unknown as {
      agentSkillCoordinator: { subscribe: (fn: () => void) => () => void };
    }).agentSkillCoordinator;
    const unsubSpy = jest.fn();
    const subscribeSpy = jest.spyOn(coordinator, 'subscribe').mockReturnValue(unsubSpy);

    tab.display();
    tab.selectCategory('agents-skills');
    expect(subscribeSpy).toHaveBeenCalledTimes(1);
    expect(unsubSpy).not.toHaveBeenCalled();

    tab.selectCategory('general');
    expect(unsubSpy).toHaveBeenCalledTimes(1);
  });

  it('updates toggles and approved action rules without tearing down the entire settings shell', async () => {
    jest.spyOn(ApprovalManager, 'getApprovedActionRules').mockResolvedValue([
      { raw: 'Bash(ls)', toolName: 'Bash', pattern: 'ls' },
    ]);
    const removeSpy = jest.spyOn(ApprovalManager, 'removeApprovedActionRule').mockResolvedValue(undefined);

    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });
    tab.display();

    const initialShell = container.querySelector('.claudian-plus-settings-shell');
    expect(initialShell).not.toBeNull();

    await Promise.resolve();
    await Promise.resolve();

    const removeBtn = container.querySelector('.claudian-approved-remove-btn');
    expect(removeBtn).not.toBeNull();
    removeBtn!.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(removeSpy).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.claudian-plus-settings-shell')).toBe(initialShell);

    const autoTitleSetting = findCapturedSetting('Auto-generate conversation titles');
    expect(autoTitleSetting).toBeDefined();
    await autoTitleSetting!.toggles[0].onChangeCb?.(true);

    expect(container.querySelector('.claudian-plus-settings-shell')).toBe(initialShell);
    expect(container.querySelector('[data-setting-key="title-model"]')).not.toBeNull();
  });

  it('debounces rapid slider and text input writes and flushes on hide', async () => {
    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });
    tab.display();

    const userNameSetting = findCapturedSetting('What should Claudian Plus call you?');
    expect(userNameSetting).toBeDefined();

    (plugin.mutateSettings as jest.Mock).mockClear();

    void userNameSetting!.texts[0].onChangeCb?.('B');
    void userNameSetting!.texts[0].onChangeCb?.('Bo');
    void userNameSetting!.texts[0].onChangeCb?.('Bob');

    expect(plugin.mutateSettings).not.toHaveBeenCalled();

    jest.advanceTimersByTime(250);
    await Promise.resolve();
    expect(plugin.mutateSettings).toHaveBeenCalledTimes(1);
    expect(plugin.settings.userName).toBe('Bob');

    // Also flush uncommitted slider change on hide
    tab.selectCategory('appearance');
    (plugin.mutateSettings as jest.Mock).mockClear();

    const maxTabsSetting = findCapturedSetting('Maximum chat tabs');
    expect(maxTabsSetting).toBeDefined();
    void maxTabsSetting!.sliders[0].onChangeCb?.(6);
    void maxTabsSetting!.sliders[0].onChangeCb?.(7);

    expect(plugin.mutateSettings).not.toHaveBeenCalled();
    tab.hide();
    await Promise.resolve();
    // 1 call flushes the debounced maxTabs slider; 1 call persists settingsLastCategory on hide
    expect(plugin.mutateSettings).toHaveBeenCalledTimes(2);
    expect(plugin.settings.maxTabs).toBe(7);
    expect(plugin.settings.settingsLastCategory).toBe('appearance');
  });

  it('interpolates the error message when a provider subpage fails to initialize', async () => {
    jest.spyOn(ProviderWorkspaceRegistry, 'ensureInitialized').mockRejectedValueOnce(
      new Error('CLI binary crashed'),
    );

    const container = createMockEl();
    Object.defineProperty(tab, 'containerEl', { value: container });
    tab.display();
    tab.selectCategory('providers:codex');

    await Promise.resolve();
    await Promise.resolve();

    const errorEl = container.querySelector('.claudian-plus-setting-validation-error');
    expect(errorEl).not.toBeNull();
    expect(errorEl?.textContent).toContain('CLI binary crashed');
    expect(errorEl?.textContent).not.toContain('{error}');
  });
});
