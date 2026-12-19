import { buildPartialReplacement, groupDiffHunks } from '@/features/inline-edit/diffHunks';

describe('inline-edit diffHunks', () => {
  it('groups contiguous edits into hunks and preserves skipped lines in partial replacement', () => {
    const segments = groupDiffHunks([
      { type: 'equal', text: 'line 1' },
      { type: 'delete', text: 'old A' },
      { type: 'insert', text: 'new A' },
      { type: 'equal', text: 'line 3' },
      { type: 'delete', text: 'old B' },
      { type: 'insert', text: 'new B' },
    ]);

    const hunks = segments.filter((seg) => seg.kind === 'hunk');
    expect(hunks).toHaveLength(2);

    const onlyFirst = buildPartialReplacement(segments, new Set(['hunk-0']));
    expect(onlyFirst).toBe('line 1\nnew A\nline 3\nold B');

    const onlySecond = buildPartialReplacement(segments, new Set(['hunk-1']));
    expect(onlySecond).toBe('line 1\nold A\nline 3\nnew B');
  });
});
