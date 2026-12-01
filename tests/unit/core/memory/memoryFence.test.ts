import {
  extractMemoryOperations,
  stripMemoryFences,
} from '@/core/memory/memoryFence';

describe('memoryFence', () => {
  it('extracts valid add, replace, and remove operations from closed claudian-memory fence', () => {
    const markdown = [
      'Sure, I will use pnpm from now on.',
      '',
      '```claudian-memory',
      JSON.stringify({
        ops: [
          { action: 'add', section: 'User Preferences', content: 'Prefer pnpm over npm' },
          { action: 'replace', match: 'npm', section: 'User Preferences', content: 'Use pnpm' },
          { action: 'remove', match: 'yarn' },
        ],
      }),
      '```',
    ].join('\n');

    const ops = extractMemoryOperations(markdown);
    expect(ops).toEqual([
      { action: 'add', section: 'User Preferences', content: 'Prefer pnpm over npm' },
      { action: 'replace', match: 'npm', section: 'User Preferences', content: 'Use pnpm' },
      { action: 'remove', match: 'yarn' },
    ]);
  });

  it('strips closed claudian-memory fence cleanly without leaving dangling extra whitespace', () => {
    const markdown = [
      'Here is your answer.',
      '',
      '```claudian-memory',
      '{"ops":[{"action":"add","section":"Preferences","content":"Concise answers"}]}',
      '```',
    ].join('\n');

    expect(stripMemoryFences(markdown)).toBe('Here is your answer.');
  });

  it('hides unclosed claudian-memory fence and partial opening prefix during streaming', () => {
    const openingPartial = 'Done with the refactor.\n\n```claudian-mem';
    expect(stripMemoryFences(openingPartial, { streaming: true })).toBe('Done with the refactor.');

    const streamingBody = 'Done with the refactor.\n\n```claudian-memory\n{"ops":[{"action":"add"';
    expect(stripMemoryFences(streamingBody, { streaming: true })).toBe('Done with the refactor.');

    // Does NOT hide ordinary code fences or claudian-ui fences
    const uiOpening = 'Here is a chart:\n\n```claudian-ui\nroot = Col([])';
    expect(stripMemoryFences(uiOpening, { streaming: true })).toBe(uiOpening);

    const cssOpening = 'CSS:\n\n```css\n.a { color: red; }';
    expect(stripMemoryFences(cssOpening, { streaming: true })).toBe(cssOpening);
  });

  it('ignores claudian-memory examples nested inside another outer code fence', () => {
    const markdown = [
      'Example syntax:',
      '',
      '````markdown',
      '```claudian-memory',
      '{"ops":[{"action":"add","section":"Test","content":"Should not execute"}]}',
      '```',
      '````',
    ].join('\n');

    expect(extractMemoryOperations(markdown)).toEqual([]);
    expect(stripMemoryFences(markdown)).toBe(markdown);
  });

  it('tolerates invalid JSON or invalid ops gracefully without throwing', () => {
    const markdown = [
      'Answer text.',
      '',
      '```claudian-memory',
      '{not valid json',
      '```',
    ].join('\n');

    expect(extractMemoryOperations(markdown)).toEqual([]);
    expect(stripMemoryFences(markdown)).toBe('Answer text.');
  });

  it('filters malformed individual ops and rejects multi-line / oversized op contents', () => {
    const markdown = [
      'Done.',
      '',
      '```claudian-memory',
      JSON.stringify({
        ops: [
          { action: 'add', section: 'Prefs', content: '' },
          { action: 'unknown', content: 'ignored' },
          { action: 'remove', match: '' },
          { action: 'add', section: 'Prefs', content: 'Line 1\nLine 2' },
          { action: 'add', section: 'Prefs', content: 'Valid single-line rule' },
        ],
      }),
      '```',
    ].join('\n');

    expect(extractMemoryOperations(markdown)).toEqual([
      { action: 'add', section: 'Prefs', content: 'Line 1 Line 2' },
      { action: 'add', section: 'Prefs', content: 'Valid single-line rule' },
    ]);
  });

  it('parses an unclosed trailing claudian-memory block at turn end only when JSON is valid', () => {
    const markdown = [
      'Got it.',
      '',
      '```claudian-memory',
      '{"ops":[{"action":"add","section":"User Preferences","content":"Prefer TypeScript"}]}',
    ].join('\n');

    expect(extractMemoryOperations(markdown)).toEqual([
      { action: 'add', section: 'User Preferences', content: 'Prefer TypeScript' },
    ]);
    expect(stripMemoryFences(markdown)).toBe('Got it.');
  });
});
