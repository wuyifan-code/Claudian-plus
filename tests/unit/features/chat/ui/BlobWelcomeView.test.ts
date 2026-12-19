import { createMockEl } from '@test/helpers/mockElement';

import { getLocale, setLocale } from '@/i18n/i18n';

const mockEngine = {
  setEvent: jest.fn(),
  setState: jest.fn(),
  setSize: jest.fn(),
  pause: jest.fn(),
  resume: jest.fn(),
  destroy: jest.fn(),
  measureIdleCpu: jest.fn(),
  getState: jest.fn().mockReturnValue('idle'),
};

jest.mock('@/shared/blob/BlobEngine', () => ({
  createBlobEngine: jest.fn(() => mockEngine),
}));

import { BlobWelcomeView } from '@/features/chat/ui/BlobWelcomeView';

describe('BlobWelcomeView', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (globalThis as { window?: unknown }).window = {
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
    };
  });

  afterEach(() => {
    setLocale('en');
    jest.useRealTimers();
    delete (globalThis as { window?: unknown }).window;
  });

  it('renders localized greeting for English and Chinese locales', () => {
    const view = new BlobWelcomeView({
      vaultName: 'Research',
      followPointer: false,
    });

    const prevLocale = getLocale();
    try {
      setLocale('en');
      const enContainer = createMockEl();
      view.mount(enContainer as unknown as HTMLElement);
      expect(enContainer.querySelector('.claudian-plus-welcome__greeting')?.textContent).toMatch(/^Good (morning|afternoon|evening), Research$/);
      view.unmount();

      setLocale('zh-CN');
      const zhContainer = createMockEl();
      view.mount(zhContainer as unknown as HTMLElement);
      expect(zhContainer.querySelector('.claudian-plus-welcome__greeting')?.textContent).toMatch(/^(早上好|下午好|晚上好)，Research$/);
      view.unmount();
    } finally {
      setLocale(prevLocale);
    }
  });

  it('pauses, resumes, and clears onboarding interval on unmount', () => {
    const view = new BlobWelcomeView({
      vaultName: 'Test Vault',
      followPointer: false,
    });
    const container = createMockEl();

    view.mount(container as unknown as HTMLElement);
    expect(container.querySelector('.claudian-plus-welcome-hint')?.textContent).toBeTruthy();
    view.playOnboarding();

    view.pause();
    expect(mockEngine.pause).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1200);
    expect(mockEngine.setState).not.toHaveBeenCalled();

    view.resume();
    expect(mockEngine.resume).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(1200);
    expect(mockEngine.setState).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(mockEngine.destroy).toHaveBeenCalledTimes(1);

    mockEngine.setState.mockClear();
    jest.advanceTimersByTime(5000);
    expect(mockEngine.setState).not.toHaveBeenCalled();
  });
});
