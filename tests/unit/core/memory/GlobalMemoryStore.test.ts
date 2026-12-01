import {
  DEFAULT_GLOBAL_MEMORY_BACKUP_PATH,
  DEFAULT_GLOBAL_MEMORY_MAX_CHARS,
  DEFAULT_GLOBAL_MEMORY_MAX_LINES,
  DEFAULT_GLOBAL_MEMORY_PATH,
  type GlobalMemoryStorageAdapter,
  GlobalMemoryStore,
} from '@/core/memory/GlobalMemoryStore';
import type { MemoryDirectiveOp } from '@/core/memory/memoryFence';

function createInMemoryStorage(initialFiles: Record<string, string> = {}): {
  storage: GlobalMemoryStorageAdapter;
  files: Record<string, string>;
  readCount: () => number;
  statCount: () => number;
  bumpMtime: (path: string) => void;
} {
  const files: Record<string, string> = { ...initialFiles };
  const mtimes: Record<string, number> = {};
  let nextMtime = 1000;
  for (const key of Object.keys(files)) {
    mtimes[key] = nextMtime++;
  }
  let reads = 0;
  let stats = 0;

  const storage: GlobalMemoryStorageAdapter = {
    exists: async (p) => p in files,
    read: async (p) => {
      reads += 1;
      if (!(p in files)) throw new Error(`ENOENT: ${p}`);
      return files[p];
    },
    write: async (p, content) => {
      files[p] = content;
      mtimes[p] = nextMtime++;
    },
    delete: async (p) => {
      delete files[p];
      delete mtimes[p];
    },
    stat: async (p) => {
      stats += 1;
      if (!(p in files)) return null;
      return { mtimeMs: mtimes[p] ?? 0, size: files[p].length };
    },
  };

  return {
    storage,
    files,
    readCount: () => reads,
    statCount: () => stats,
    bumpMtime: (p) => {
      mtimes[p] = nextMtime++;
    },
  };
}

describe('GlobalMemoryStore', () => {
  it('returns empty snapshot when MEMORY.md does not exist', async () => {
    const { storage } = createInMemoryStorage();
    const store = new GlobalMemoryStore(storage);

    const snapshot = await store.readForPrompt();
    expect(snapshot).toEqual({
      content: '',
      totalLines: 0,
      keptLines: 0,
      truncated: false,
      entryCount: 0,
    });
  });

  it('caches reads by stat mtime+size and reloads after external edit', async () => {
    const { storage, files, readCount, bumpMtime } = createInMemoryStorage({
      [DEFAULT_GLOBAL_MEMORY_PATH]: '# Global Memory\n\n## User Preferences\n- Use pnpm\n',
    });
    const store = new GlobalMemoryStore(storage);

    const first = await store.readForPrompt();
    const second = await store.readForPrompt();
    expect(first.content).toContain('- Use pnpm');
    expect(second.content).toBe(first.content);
    expect(readCount()).toBe(1);

    // Simulate external editor edit
    files[DEFAULT_GLOBAL_MEMORY_PATH] = '# Global Memory\n\n## User Preferences\n- Use bun\n';
    bumpMtime(DEFAULT_GLOBAL_MEMORY_PATH);

    const third = await store.readForPrompt();
    expect(third.content).toContain('- Use bun');
    expect(readCount()).toBe(2);
  });

  it('truncates snapshot by maxLines and maxChars cleanly at line boundaries', async () => {
    const lines = ['# Global Memory', '', '## User Preferences'];
    for (let i = 1; i <= 250; i++) {
      lines.push(`- Rule number ${i} with enough padding to test truncation`);
    }
    const { storage } = createInMemoryStorage({
      [DEFAULT_GLOBAL_MEMORY_PATH]: lines.join('\n'),
    });
    const store = new GlobalMemoryStore(storage);

    const snapshot = await store.readForPrompt({ maxLines: 10, maxChars: DEFAULT_GLOBAL_MEMORY_MAX_CHARS });
    expect(snapshot.truncated).toBe(true);
    expect(snapshot.keptLines).toBeLessThanOrEqual(10);
    expect(snapshot.totalLines).toBe(lines.length);
    expect(snapshot.content.split('\n').length).toBeLessThanOrEqual(10);

    const charCapped = await store.readForPrompt({ maxLines: DEFAULT_GLOBAL_MEMORY_MAX_LINES, maxChars: 120 });
    expect(charCapped.truncated).toBe(true);
    expect(charCapped.content.length).toBeLessThanOrEqual(120);
  });

  it('applies add operations with section grouping and case-insensitive deduplication', async () => {
    const { storage, files } = createInMemoryStorage();
    const store = new GlobalMemoryStore(storage);

    const ops: MemoryDirectiveOp[] = [
      { action: 'add', section: 'User Preferences', content: 'Prefer concise Chinese responses' },
      { action: 'add', section: 'user preferences', content: 'prefer concise chinese responses' },
      { action: 'add', section: 'Feedback & Corrections', content: '- Never use npm install' },
    ];

    const result = await store.applyOperations(ops);
    expect(result.changed).toBe(true);
    expect(result.previousContent).toBeNull();
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('## User Preferences');
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('- Prefer concise Chinese responses');
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('## Feedback & Corrections');
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('- Never use npm install');
    // Duplicate ignored
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH].match(/concise Chinese/gi)).toHaveLength(1);
    // Leading bullet stripped so no double '- - '
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).not.toContain('- - Never');
  });

  it('applies replace and remove operations and cleans up empty sections', async () => {
    const initial = [
      '# Global Memory',
      '',
      '## User Preferences',
      '- Use npm for JS packages',
      '- Reply in English',
      '',
      '## Temporary',
      '- Old project flag --legacy',
      '',
    ].join('\n');
    const { storage, files } = createInMemoryStorage({
      [DEFAULT_GLOBAL_MEMORY_PATH]: initial,
    });
    const store = new GlobalMemoryStore(storage);

    const result = await store.applyOperations([
      { action: 'replace', match: 'Use npm', section: 'User Preferences', content: 'Use pnpm for JS packages' },
      { action: 'remove', match: '--legacy' },
    ]);

    expect(result.changed).toBe(true);
    expect(result.previousContent).toBe(initial);
    expect(files[DEFAULT_GLOBAL_MEMORY_BACKUP_PATH]).toBe(initial);
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('- Use pnpm for JS packages');
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).not.toContain('Use npm');
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).not.toContain('--legacy');
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).not.toContain('## Temporary');
  });

  it('falls back to add when replace does not find a matching entry', async () => {
    const { storage, files } = createInMemoryStorage({
      [DEFAULT_GLOBAL_MEMORY_PATH]: '# Global Memory\n\n## User Preferences\n- Use dark mode\n',
    });
    const store = new GlobalMemoryStore(storage);

    const result = await store.applyOperations([
      { action: 'replace', match: 'nonexistent preference', section: 'User Preferences', content: 'Always use TDD' },
    ]);

    expect(result.changed).toBe(true);
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('- Always use TDD');
  });

  it('supports undo via restoreContent and deletes file if previousContent was null', async () => {
    const { storage, files } = createInMemoryStorage();
    const store = new GlobalMemoryStore(storage);

    const first = await store.applyOperations([
      { action: 'add', section: 'User Preferences', content: 'Rule A' },
    ]);
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('- Rule A');

    await store.restoreContent(first.previousContent);
    expect(DEFAULT_GLOBAL_MEMORY_PATH in files).toBe(false);

    await store.saveRaw('# Global Memory\n\n## Notes\n- Original\n');
    const second = await store.applyOperations([
      { action: 'add', section: 'Notes', content: 'Added' },
    ]);
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toContain('- Added');

    await store.restoreContent(second.previousContent);
    expect(files[DEFAULT_GLOBAL_MEMORY_PATH]).toBe('# Global Memory\n\n## Notes\n- Original\n');
  });

  it('serializes concurrent applyOperations calls without losing updates', async () => {
    const { storage, files } = createInMemoryStorage();
    const store = new GlobalMemoryStore(storage);

    await Promise.all([
      store.applyOperations([{ action: 'add', section: 'User Preferences', content: 'Rule 1' }]),
      store.applyOperations([{ action: 'add', section: 'User Preferences', content: 'Rule 2' }]),
      store.applyOperations([{ action: 'add', section: 'User Preferences', content: 'Rule 3' }]),
    ]);

    const text = files[DEFAULT_GLOBAL_MEMORY_PATH];
    expect(text).toContain('- Rule 1');
    expect(text).toContain('- Rule 2');
    expect(text).toContain('- Rule 3');
  });

  it('clears global memory while saving backup', async () => {
    const original = '# Global Memory\n\n## User Preferences\n- Keep it short\n';
    const { storage, files } = createInMemoryStorage({
      [DEFAULT_GLOBAL_MEMORY_PATH]: original,
    });
    const store = new GlobalMemoryStore(storage);

    await store.clear();
    expect(files[DEFAULT_GLOBAL_MEMORY_BACKUP_PATH]).toBe(original);
    expect(DEFAULT_GLOBAL_MEMORY_PATH in files).toBe(false);
  });
});
