import { formatCliPathError, validateCliPath } from '@/shared/settings/ProviderCliPathSetting';

jest.mock('@/shared/settings/cliPathResolver', () => ({
  createDebouncedAsyncRunner: jest.fn(),
  detectCliPath: jest.fn(),
  resolveCliPathInput: jest.fn(),
}));

import { resolveCliPathInput } from '@/shared/settings/cliPathResolver';

const mockedResolve = resolveCliPathInput as jest.MockedFunction<typeof resolveCliPathInput>;

describe('ProviderCliPathSetting helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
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
});
