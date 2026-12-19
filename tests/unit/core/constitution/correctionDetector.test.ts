import { detectCorrectionSuggestion } from '@/core/constitution';

describe('detectCorrectionSuggestion', () => {
  it('detects Chinese and English correction directives and classifies targets', () => {
    const zhRules = detectCorrectionSuggestion('以后新建笔记的目录不要放在根目录，统一写到 Inbox 文件夹');
    expect(zhRules).not.toBeNull();
    expect(zhRules?.target).toBe('rules');
    expect(zhRules?.trigger).toBe('以后');

    const enSoul = detectCorrectionSuggestion('From now on always respond in a concise tone');
    expect(enSoul).not.toBeNull();
    expect(enSoul?.target).toBe('soul');

    const zhMem = detectCorrectionSuggestion('记住我平时主力用 Rust 和 Obsidian');
    expect(zhMem).not.toBeNull();
    expect(zhMem?.target).toBe('memory');
  });

  it('ignores code blocks, short prompts, and normal informational questions', () => {
    expect(detectCorrectionSuggestion('hi')).toBeNull();
    expect(detectCorrectionSuggestion('```ts\nconst x = "never use var";\n```')).toBeNull();
    expect(detectCorrectionSuggestion('Can you always explain how TypeScript generics work?')).toBeNull();
  });
});
