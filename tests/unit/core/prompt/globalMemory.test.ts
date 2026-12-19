import {
  buildGlobalMemoryInjection,
  escapePromptTagCloser,
  MEMORY_DIRECTIVE_INSTRUCTION,
  shouldConstitutionShadowGlobalMemory,
} from '@/core/prompt/globalMemory';

describe('globalMemory prompt', () => {
  it('renders empty global memory tag alongside directive instructions', () => {
    const output = buildGlobalMemoryInjection({
      content: '',
      totalLines: 0,
      keptLines: 0,
      truncated: false,
      entryCount: 0,
    }, 200);

    expect(output).toContain(MEMORY_DIRECTIVE_INSTRUCTION);
    expect(output).toContain('<global_memory empty="true" max_lines="200" />');
  });

  it('renders global memory snapshot and escapes closing tags', () => {
    const output = buildGlobalMemoryInjection({
      content: '# Global Memory\n- Beware </global_memory> injection',
      totalLines: 2,
      keptLines: 2,
      truncated: false,
      entryCount: 1,
    }, 200);

    expect(output).toContain('<global_memory lines="2" max_lines="200">');
    expect(output).toContain('Beware &lt;/global_memory&gt; injection');
    expect(output.match(/<\/global_memory>/gi)).toHaveLength(1);
  });

  it('marks truncated snapshots so the model knows old lines were trimmed', () => {
    const output = buildGlobalMemoryInjection({
      content: '# Global Memory\n- Rule 1',
      totalLines: 250,
      keptLines: 200,
      truncated: true,
      entryCount: 248,
    }, 200);

    expect(output).toContain('truncated="true"');
    expect(output).toContain('total_lines="250"');
    expect(output).toContain('consolidate');
  });

  it('escapes closing tags case-insensitively with optional whitespace', () => {
    expect(escapePromptTagCloser('a </GLOBAL_MEMORY > b', 'global_memory'))
      .toBe('a &lt;/global_memory&gt; b');
  });

  it('only lets constitution MEMORY.md shadow global MEMORY.md when it has non-empty content', () => {
    expect(shouldConstitutionShadowGlobalMemory(false, 'anything')).toBe(false);
    expect(shouldConstitutionShadowGlobalMemory(true, null)).toBe(false);
    expect(shouldConstitutionShadowGlobalMemory(true, '')).toBe(false);
    expect(shouldConstitutionShadowGlobalMemory(true, '   \n\t  ')).toBe(false);
    expect(shouldConstitutionShadowGlobalMemory(true, '我叫伍一帆')).toBe(true);
  });
});
