import { createMockEl } from '@test/helpers/mockElement';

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
    jest.useRealTimers();
    delete (globalThis as { window?: unknown }).window;
  });

  it('pauses, resumes, and clears onboarding interval on unmount', () => {
    const view = new BlobWelcomeView({
      vaultName: 'Test Vault',
      followPointer: false,
    });
    const container = createMockEl();

    view.mount(container as unknown as HTMLElement);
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
