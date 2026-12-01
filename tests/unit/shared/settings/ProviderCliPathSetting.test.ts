const mockSettingCallbacks: {
  onTextChange?: (value: string) => void;
  onAutoDetectClick?: () => Promise<void>;
  inputEl?: FakeEl;
} = {};

interface FakeEl {
  classes: Set<string>;
  text: string;
  value: string;
  listeners: Record<string, Array<() => void>>;
  children: FakeEl[];
  createDiv: (opts?: { cls?: string }) => FakeEl;
  addClass: (cls: string) => void;
  toggleClass: (cls: string, force: boolean) => void;
  setText: (text: string) => void;
  addEventListener: (event: string, cb: () => void) => void;
}

function createFakeEl(cls = ''): FakeEl {
  const el: FakeEl = {
    classes: new Set(cls.split(/\s+/).filter(Boolean)),
    text: '',
    value: '',
    listeners: {},
    children: [],
    createDiv(opts?: { cls?: string }) {
      const child = createFakeEl(opts?.cls ?? '');
      el.children.push(child);
      return child;
    },
    addClass(name: string) {
      el.classes.add(name);
    },
    toggleClass(name: string, force: boolean) {
      if (force) el.classes.add(name);
      else el.classes.delete(name);
    },
    setText(text: string) {
      el.text = text;
    },
    addEventListener(event: string, cb: () => void) {
      (el.listeners[event] ??= []).push(cb);
    },
  };
  return el;
}

jest.mock('obsidian', () => ({
  Setting: class MockSetting {
    setName() { return this; }
    setDesc() { return this; }
    addText(cb: (text: Record<string, unknown>) => void) {
      const inputEl = createFakeEl();
      mockSettingCallbacks.inputEl = inputEl;
      const textControl: Record<string, unknown> = { inputEl };
      textControl.setPlaceholder = () => textControl;
      textControl.setValue = (val: string) => {
        inputEl.value = val;
        return textControl;
      };
      textControl.onChange = (fn: (val: string) => void) => {
        mockSettingCallbacks.onTextChange = fn;
        return textControl;
      };
      cb(textControl);
      return this;
    }
    addButton(cb: (btn: Record<string, unknown>) => void) {
      const buttonControl: Record<string, unknown> = {};
      buttonControl.setButtonText = () => buttonControl;
      buttonControl.onClick = (fn: () => Promise<void>) => {
        mockSettingCallbacks.onAutoDetectClick = fn;
        return buttonControl;
      };
      cb(buttonControl);
      return this;
    }
  },
}));

jest.mock('@/shared/settings/cliPathResolver', () => ({
  createDebouncedAsyncRunner: jest.fn(),
  detectCliPath: jest.fn(),
  resolveCliPathInput: jest.fn(),
}));

import {
  createDebouncedAsyncRunner,
  detectCliPath,
  resolveCliPathInput,
} from '@/shared/settings/cliPathResolver';
import {
  formatCliPathError,
  renderProviderCliPathSetting,
  validateCliPath,
} from '@/shared/settings/ProviderCliPathSetting';

const mockedCreateRunner = createDebouncedAsyncRunner as jest.MockedFunction<typeof createDebouncedAsyncRunner>;
const mockedDetect = detectCliPath as jest.MockedFunction<typeof detectCliPath>;
const mockedResolve = resolveCliPathInput as jest.MockedFunction<typeof resolveCliPathInput>;

describe('ProviderCliPathSetting', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSettingCallbacks.onTextChange = undefined;
    mockSettingCallbacks.onAutoDetectClick = undefined;
    mockSettingCallbacks.inputEl = undefined;
  });

  it('formats CLI path errors using localized strings', () => {
    expect(formatCliPathError('not-a-file')).toBe('Path is a directory, not a file');
    expect(formatCliPathError('not-found')).toBe('Path does not exist');
    expect(formatCliPathError('not-absolute')).toBe('Path does not exist');
  });

  it('validates CLI path inputs through resolveCliPathInput', async () => {
    mockedResolve.mockResolvedValueOnce({ path: '/usr/local/bin/kimi', error: null });
    await expect(validateCliPath('kimi', 'kimi', '/usr/local/bin')).resolves.toBeNull();
    expect(mockedResolve).toHaveBeenCalledWith('kimi', 'kimi', '/usr/local/bin');

    mockedResolve.mockResolvedValueOnce({ path: null, error: 'not-a-file' });
    await expect(validateCliPath('/tmp', 'kimi')).resolves.toBe('Path is a directory, not a file');
  });

  it('persists resolved paths, handles auto-detect, and cancels stale generations', async () => {
    let runnerTask: ((value: unknown, generation: number) => Promise<void>) | null = null;
    let generation = 0;
    const schedule = jest.fn();
    const flush = jest.fn(async (value: unknown) => {
      const gen = ++generation;
      await runnerTask?.(value, gen);
    });
    mockedCreateRunner.mockImplementation((task) => {
      runnerTask = task;
      return {
        schedule,
        flush,
        nextGeneration: () => ++generation,
        isLatest: (gen: number) => gen === generation,
        cancel: jest.fn(),
      };
    });

    mockedResolve.mockResolvedValueOnce({ path: '', error: null });
    const container = createFakeEl();
    const onPersistPath = jest.fn(async () => undefined);

    renderProviderCliPathSetting({
      container: container as unknown as HTMLElement,
      name: 'CLI path',
      desc: 'Path to CLI',
      binaryName: 'kimi',
      placeholder: '/usr/local/bin/kimi',
      currentValue: '',
      getEnvPath: () => '/usr/local/bin',
      onPersistPath,
    });

    const validationEl = container.children[0];

    mockSettingCallbacks.onTextChange?.('/custom/kimi');
    expect(schedule).toHaveBeenCalledWith('/custom/kimi');

    // Auto-detect miss shows validation message without persisting
    mockedDetect.mockResolvedValueOnce(null);
    await mockSettingCallbacks.onAutoDetectClick?.();
    expect(validationEl.classes.has('claudian-plus-hidden')).toBe(false);
    expect(onPersistPath).not.toHaveBeenCalled();

    // Auto-detect hit updates input and persists normalized path
    mockedDetect.mockResolvedValueOnce('/usr/local/bin/kimi');
    mockedResolve.mockResolvedValueOnce({ path: '/usr/local/bin/kimi', error: null });
    await mockSettingCallbacks.onAutoDetectClick?.();
    expect(mockSettingCallbacks.inputEl?.value).toBe('/usr/local/bin/kimi');
    expect(onPersistPath).toHaveBeenCalledWith('/usr/local/bin/kimi');
    expect(validationEl.classes.has('claudian-plus-hidden')).toBe(true);

    // Stale generation result is ignored
    let resolveStale!: (value: { path: string | null; error: null }) => void;
    mockedResolve.mockImplementationOnce(() => new Promise((resolve) => {
      resolveStale = resolve;
    }));
    const stalePromise = flush('/old/kimi');
    ++generation; // newer edit supersedes stalePromise
    resolveStale({ path: '/old/kimi', error: null });
    await stalePromise;
    expect(onPersistPath).toHaveBeenCalledTimes(1);
  });
});
