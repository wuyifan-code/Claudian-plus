import {
  buildSystemPrompt,
  computeSystemPromptKey,
  type SystemPromptSettings,
} from '@/core/prompt/mainAgent';

describe('mainAgent system prompt', () => {
  const baseSettings: SystemPromptSettings = {
    mediaFolder: 'attachments',
    customPrompt: '',
    vaultPath: '/test/vault',
    userName: 'TestUser',
  };

  describe('buildSystemPrompt with appendices', () => {
    it('includes appendices before custom instructions', () => {
      const settings: SystemPromptSettings = {
        ...baseSettings,
        customPrompt: 'Be concise.',
      };

      const prompt = buildSystemPrompt(settings, {
        appendices: ['## Response Format\n\n- Use concise bullets'],
      });

      const appendixIndex = prompt.indexOf('## Response Format');
      const customIndex = prompt.indexOf('## Custom Instructions');

      expect(appendixIndex).toBeGreaterThan(-1);
      expect(customIndex).toBeGreaterThan(-1);
      expect(appendixIndex).toBeLessThan(customIndex);
      expect(prompt).toContain('- Use concise bullets');
    });

    it('does not include empty appendices', () => {
      const prompt = buildSystemPrompt(baseSettings, { appendices: ['   '] });
      expect(prompt).not.toContain('## Response Format');
    });
  });

  describe('computeSystemPromptKey with appendices', () => {
    it('produces different keys when appendices change', () => {
      const key1 = computeSystemPromptKey(baseSettings, {
        appendices: ['Appendix A'],
      });
      const key2 = computeSystemPromptKey(baseSettings, {
        appendices: ['Appendix B'],
      });

      expect(key1).not.toBe(key2);
    });

    it('produces same key when appendices are the same', () => {
      const key1 = computeSystemPromptKey(baseSettings, { appendices: ['Same'] });
      const key2 = computeSystemPromptKey(baseSettings, { appendices: ['Same'] });

      expect(key1).toBe(key2);
    });

    it('ignores empty appendices in key computation', () => {
      const keyEmpty = computeSystemPromptKey(baseSettings, { appendices: [''] });
      const keyNone = computeSystemPromptKey(baseSettings, {});

      expect(keyEmpty).toBe(keyNone);
    });
  });
});
