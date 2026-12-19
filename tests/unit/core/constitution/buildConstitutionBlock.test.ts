import { buildConstitutionBlock, type ConstitutionSnapshot } from '@/core/constitution';

function makeSnapshot(overrides: Partial<ConstitutionSnapshot> = {}): ConstitutionSnapshot {
  return {
    folder: 'Agent',
    soul: {
      path: 'Agent/SOUL.md',
      exists: false,
      content: '',
      truncated: false,
      rawChars: 0,
      keptChars: 0,
      estimatedTokens: 0,
    },
    rules: {
      path: 'Agent/RULES.md',
      exists: false,
      content: '',
      truncated: false,
      rawChars: 0,
      keptChars: 0,
      estimatedTokens: 0,
    },
    memory: {
      path: 'Agent/MEMORY.md',
      exists: false,
      content: '',
      truncated: false,
      rawChars: 0,
      keptChars: 0,
      estimatedTokens: 0,
    },
    hash: '0011223344556677',
    hasContent: false,
    truncated: false,
    estimatedTokens: 0,
    ...overrides,
  };
}

describe('buildConstitutionBlock', () => {
  it('returns null when no section has content', () => {
    expect(buildConstitutionBlock(makeSnapshot())).toBeNull();
  });

  it('serializes soul, rules, and memory sections inside <agent_constitution>', () => {
    const snap = makeSnapshot({
      hasContent: true,
      soul: {
        path: 'Agent/SOUL.md',
        exists: true,
        content: 'Identity instructions',
        truncated: false,
        rawChars: 21,
        keptChars: 21,
        estimatedTokens: 6,
      },
      rules: {
        path: 'Agent/RULES.md',
        exists: true,
        content: 'Vault rules',
        truncated: true,
        rawChars: 5000,
        keptChars: 11,
        estimatedTokens: 3,
      },
      memory: {
        path: 'Agent/MEMORY.md',
        exists: true,
        content: '- Fact A',
        truncated: false,
        rawChars: 8,
        keptChars: 8,
        estimatedTokens: 2,
      },
      truncated: true,
    });

    const withMemory = buildConstitutionBlock(snap);
    expect(withMemory).toContain('<agent_constitution folder="Agent" hash="0011223344556677" truncated="true">');
    expect(withMemory).toContain('<soul>\nIdentity instructions\n</soul>');
    expect(withMemory).toContain('<rules>\nVault rules\n</rules>');
    expect(withMemory).toContain('<memory>\n- Fact A\n</memory>');

    const withoutMemory = buildConstitutionBlock(snap, { includeMemory: false });
    expect(withoutMemory).not.toContain('<memory>');
    expect(withoutMemory).toContain('<soul>');
  });
});
