import {
  buildSystemPrompt,
  buildUserPreferencesAppendix,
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

  describe('constitutionBlock integration', () => {
    it('appends constitutionBlock before customPrompt and reflects it in systemPromptKey', () => {
      const block = '<agent_constitution folder="Agent" hash="1234">\n<soul>Be brief</soul>\n</agent_constitution>';
      const prompt = buildSystemPrompt({
        ...baseSettings,
        customPrompt: 'Extra note rule.',
        constitutionBlock: block,
      });

      const constitutionIdx = prompt.indexOf('<agent_constitution');
      const customIdx = prompt.indexOf('## Custom Instructions');
      expect(constitutionIdx).toBeGreaterThan(-1);
      expect(customIdx).toBeGreaterThan(constitutionIdx);

      const withoutConst = computeSystemPromptKey(baseSettings);
      const withConst = computeSystemPromptKey({ ...baseSettings, constitutionBlock: block });
      expect(withConst).not.toBe(withoutConst);
    });
  });

  describe('userName memory precedence and buildUserPreferencesAppendix', () => {
    it('states that memory files override userName on conflict in buildSystemPrompt', () => {
      const prompt = buildSystemPrompt({ ...baseSettings, userName: 'FallbackName' });

      expect(prompt).toContain('**FallbackName**');
      expect(prompt).toContain('<global_memory>');
      expect(prompt).toContain('<agent_constitution>');
      expect(prompt.toLowerCase()).toContain('follow the memory file');
    });

    it('returns null when both userName and customPrompt are empty or whitespace', () => {
      expect(buildUserPreferencesAppendix({})).toBeNull();
      expect(buildUserPreferencesAppendix({ userName: '   ', customPrompt: '\n  ' })).toBeNull();
    });

    it('formats userName and customPrompt with explicit memory precedence', () => {
      const appendix = buildUserPreferencesAppendix({
        userName: '零五',
        customPrompt: 'Always answer concisely.',
      });

      expect(appendix).toContain('## User Context');
      expect(appendix).toContain('**零五**');
      expect(appendix).toContain('<global_memory>');
      expect(appendix).toContain('<agent_constitution>');
      expect(appendix).toContain('## Custom Instructions');
      expect(appendix).toContain('Always answer concisely.');
    });
  });
});
