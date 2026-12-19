import {
  type ConstitutionStorageAdapter,
  ConstitutionStore,
  DEFAULT_CONSTITUTION_FOLDER,
  estimateTokens,
  MEMORY_FILENAME,
  normalizeConstitutionFolder,
  RULES_FILENAME,
  SOUL_FILENAME,
} from '@/core/constitution';

function createMemoryVault(initial: Record<string, string> = {}): {
  adapter: ConstitutionStorageAdapter;
  files: Map<string, string>;
} {
  const files = new Map<string, string>(Object.entries(initial));
  const adapter: ConstitutionStorageAdapter = {
    exists: async (p) => files.has(p),
    read: async (p) => {
      const value = files.get(p);
      if (value === undefined) throw new Error(`Missing file: ${p}`);
      return value;
    },
    write: async (p, content) => {
      files.set(p, content);
    },
  };
  return { adapter, files };
}

describe('ConstitutionStore', () => {
  it('normalizes vault-relative folders safely and rejects parent traversal', () => {
    expect(normalizeConstitutionFolder(undefined)).toBe(DEFAULT_CONSTITUTION_FOLDER);
    expect(normalizeConstitutionFolder('  /Custom/Agent/  ')).toBe('Custom/Agent');
    expect(normalizeConstitutionFolder('../escape')).toBe(DEFAULT_CONSTITUTION_FOLDER);
    expect(normalizeConstitutionFolder('C:\\abs')).toBe(DEFAULT_CONSTITUTION_FOLDER);
  });

  it('estimates CJK and Latin tokens locally', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('abcd')).toBe(1);
    expect(estimateTokens('中文')).toBe(2);
    expect(estimateTokens('中文abcd')).toBe(3);
  });

  it('returns empty snapshot without writing any files when none exist', async () => {
    const { adapter, files } = createMemoryVault();
    const store = new ConstitutionStore(adapter);

    const snapshot = await store.readSnapshot();
    expect(snapshot.hasContent).toBe(false);
    expect(snapshot.estimatedTokens).toBe(0);
    expect(snapshot.truncated).toBe(false);
    expect(files.size).toBe(0);
  });

  it('reads existing files, enforces per-file char budgets, and computes stable hashes', async () => {
    const longRules = 'A'.repeat(250);
    const { adapter } = createMemoryVault({
      [`Agent/${SOUL_FILENAME}`]: 'Be direct and cite note paths.',
      [`Agent/${RULES_FILENAME}`]: longRules,
    });
    const store = new ConstitutionStore(adapter, 'Agent');

    const snapshot = await store.readSnapshot({ rulesMaxChars: 120 });
    expect(snapshot.hasContent).toBe(true);
    expect(snapshot.soul.exists).toBe(true);
    expect(snapshot.rules.truncated).toBe(true);
    expect(snapshot.rules.keptChars).toBe(120);
    expect(snapshot.memory.exists).toBe(false);
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.hash).toMatch(/^[0-9a-f]{16}$/);

    const second = await store.readSnapshot({ rulesMaxChars: 120 });
    expect(second.hash).toBe(snapshot.hash);
  });

  it('migrates missing constitution files non-destructively without overwriting existing ones', async () => {
    const { adapter, files } = createMemoryVault({
      [`Agent/${RULES_FILENAME}`]: '# Existing Custom Rules\nKeep intact.\n',
    });
    const store = new ConstitutionStore(adapter, 'Agent');

    const result = await store.migrateIfNeeded({
      legacySystemPrompt: 'Always reply in bullet lists.',
      legacyMemoryContent: '# Global Memory\n\n- User prefers TypeScript.\n',
    });

    expect(result.folder).toBe('Agent');
    expect(result.createdFiles).toEqual([`Agent/${SOUL_FILENAME}`, `Agent/${MEMORY_FILENAME}`]);
    expect(files.get(`Agent/${SOUL_FILENAME}`)).toContain('Always reply in bullet lists.');
    expect(files.get(`Agent/${RULES_FILENAME}`)).toBe('# Existing Custom Rules\nKeep intact.\n');
    expect(files.get(`Agent/${MEMORY_FILENAME}`)).toContain('User prefers TypeScript.');
  });
});
