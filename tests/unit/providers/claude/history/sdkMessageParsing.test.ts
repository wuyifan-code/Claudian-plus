import { parseSDKMessageToChat } from '@/providers/claude/history/sdkMessageParsing';

describe('parseSDKMessageToChat', () => {
  it('strips injected <system_context> from Claude native user messages', () => {
    const parsed = parseSDKMessageToChat({
      type: 'user',
      uuid: 'user-1',
      timestamp: '2026-01-01T00:00:00.000Z',
      message: {
        role: 'user',
        content: [
          '<system_context>',
          '<global_memory path="~/.claudian-plus/MEMORY.md">',
          '- User prefers concise TypeScript examples.',
          '</global_memory>',
          '</system_context>',
          '',
          'Explain this bug',
          '',
          '<linked_note>',
          'notes/todo.md',
          '</linked_note>',
        ].join('\n'),
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.role).toBe('user');
    expect(parsed?.content).toBe('Explain this bug\n\n<linked_note>\nnotes/todo.md\n</linked_note>');
    expect(parsed?.displayContent).toBe('Explain this bug');
  });

  it('strips injected <system_context> from plain-text user messages without XML context', () => {
    const parsed = parseSDKMessageToChat({
      type: 'user',
      uuid: 'user-2',
      timestamp: '2026-01-01T00:00:01.000Z',
      message: {
        role: 'user',
        content: [
          {
            type: 'text',
            text: [
              '<system_context>',
              '<memory_instructions>...</memory_instructions>',
              '</system_context>',
              '',
              'Hello Claude',
            ].join('\n'),
          },
        ],
      },
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.content).toBe('Hello Claude');
    expect(parsed?.displayContent).toBeUndefined();
  });
});
