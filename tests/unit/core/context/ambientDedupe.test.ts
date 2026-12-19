import { AmbientContextDeduplicator } from '@/core/context/ambientDedupe';
import type { AmbientContextSnapshot } from '@/core/context/types';

function makeSnapshot(overrides: {
  path?: string;
  content?: string;
  heading?: string;
  mode?: 'auto' | 'ignored';
} = {}): AmbientContextSnapshot {
  return {
    timestamp: 1,
    mode: overrides.mode ?? 'auto',
    document: {
      path: overrides.path ?? 'Notes/Design.md',
      basename: 'Design',
      extension: 'md',
      frontmatter: { status: 'active' },
      tags: [],
      tableOfContents: [{ heading: overrides.heading ?? 'Intro', level: 1, line: 1 }],
    },
    focus: {
      type: 'section',
      heading: overrides.heading ?? 'Intro',
      content: overrides.content ?? 'Initial section body',
    },
    graph: {
      inlinks: ['Index.md'],
      outlinks: [],
    },
  };
}

describe('AmbientContextDeduplicator', () => {
  it('emits full context on turn 1 and marks identical snapshot unchanged on turn 2 after commit', () => {
    const dedupe = new AmbientContextDeduplicator();
    const snapshot = makeSnapshot();

    const first = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 0,
      snapshot,
    });
    expect(first.unchanged).toBe(false);
    first.commit('conv-1');

    const second = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 2,
      snapshot: makeSnapshot(),
    });
    expect(second.unchanged).toBe(true);
  });

  it('does not mark turn 2 unchanged if turn 1 was never committed', () => {
    const dedupe = new AmbientContextDeduplicator();
    const snapshot = makeSnapshot();

    const first = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 0,
      snapshot,
    });
    expect(first.unchanged).toBe(false);

    const second = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 2,
      snapshot,
    });
    expect(second.unchanged).toBe(false);
  });

  it('re-emits full context when note content, path, heading, or budgets change', () => {
    const dedupe = new AmbientContextDeduplicator();

    const t1 = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 0,
      snapshot: makeSnapshot({ content: 'v1' }),
      budgets: { maxContentChars: 1000 },
    });
    expect(t1.unchanged).toBe(false);
    t1.commit();

    const t2ContentChanged = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 2,
      snapshot: makeSnapshot({ content: 'v2' }),
      budgets: { maxContentChars: 1000 },
    });
    expect(t2ContentChanged.unchanged).toBe(false);
    t2ContentChanged.commit();

    const longBody = 'x'.repeat(1500);
    const t3PathChanged = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 4,
      snapshot: makeSnapshot({ path: 'Notes/Other.md', content: longBody }),
      budgets: { maxContentChars: 1000 },
    });
    expect(t3PathChanged.unchanged).toBe(false);
    t3PathChanged.commit();

    const t4BudgetChanged = dedupe.resolve({
      conversationId: 'conv-1',
      historyLength: 6,
      snapshot: makeSnapshot({ path: 'Notes/Other.md', content: longBody }),
      budgets: { maxContentChars: 2000 },
    });
    expect(t4BudgetChanged.unchanged).toBe(false);
  });

  it('resets automatically on new conversation, history shrink (rewind), or explicit reset', () => {
    const dedupe = new AmbientContextDeduplicator();
    const snapshot = makeSnapshot();

    dedupe.resolve({ conversationId: 'conv-1', historyLength: 0, snapshot }).commit();
    dedupe.resolve({ conversationId: 'conv-1', historyLength: 2, snapshot }).commit();

    // Rewind shrinks historyLength below committedHistoryLength (3)
    const afterRewind = dedupe.resolve({ conversationId: 'conv-1', historyLength: 1, snapshot });
    expect(afterRewind.unchanged).toBe(false);
    afterRewind.commit();

    // Switching conversation re-emits full snapshot
    const otherConv = dedupe.resolve({ conversationId: 'conv-2', historyLength: 4, snapshot });
    expect(otherConv.unchanged).toBe(false);
    otherConv.commit();

    // Explicit reset forces full snapshot on next turn
    dedupe.reset();
    const afterReset = dedupe.resolve({ conversationId: 'conv-2', historyLength: 6, snapshot });
    expect(afterReset.unchanged).toBe(false);
  });
});
