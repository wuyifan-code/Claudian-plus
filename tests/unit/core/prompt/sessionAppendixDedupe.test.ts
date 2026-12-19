import { buildGlobalMemoryInjection, MEMORY_DIRECTIVE_INSTRUCTION } from '@/core/prompt/globalMemory';
import { SessionAppendixDeduplicator } from '@/core/prompt/sessionAppendixDedupe';

describe('SessionAppendixDeduplicator', () => {
  it('delivers appendices on first turn and suppresses identical appendices on subsequent turns of the same session', () => {
    const dedupe = new SessionAppendixDeduplicator();
    const memory = buildGlobalMemoryInjection({
      content: '- Prefer concise TypeScript',
      keptLines: 1,
      totalLines: 1,
      entryCount: 1,
      truncated: false,
    });
    const responseFormat = '## Response form\nUse claudian-ui when helpful.';

    const turn1 = dedupe.resolve({
      sessionKey: 'sess-1',
      memoryText: memory,
      responseFormatText: responseFormat,
    });
    expect(turn1.memoryAppendix).toBe(memory);
    expect(turn1.responseFormatAppendix).toBe(responseFormat);
    turn1.commit('sess-1');

    const turn2 = dedupe.resolve({
      sessionKey: 'sess-1',
      memoryText: memory,
      responseFormatText: responseFormat,
    });
    expect(turn2.memoryAppendix).toBeNull();
    expect(turn2.responseFormatAppendix).toBeNull();
  });

  it('strips the repeated directive tutorial when memory updates mid-session after directive delivery', () => {
    const dedupe = new SessionAppendixDeduplicator();
    const memoryV1 = buildGlobalMemoryInjection({
      content: '- Rule 1',
      keptLines: 1,
      totalLines: 1,
      entryCount: 1,
      truncated: false,
    });
    const memoryV2 = buildGlobalMemoryInjection({
      content: '- Rule 1\n- Rule 2',
      keptLines: 2,
      totalLines: 2,
      entryCount: 2,
      truncated: false,
    });

    const t1 = dedupe.resolve({
      sessionKey: 'sess-1',
      memoryText: memoryV1,
      responseFormatText: 'ui-spec',
    });
    expect(t1.memoryAppendix).toContain(MEMORY_DIRECTIVE_INSTRUCTION);
    t1.commit();

    const t2 = dedupe.resolve({
      sessionKey: 'sess-1',
      memoryText: memoryV2,
      responseFormatText: 'ui-spec',
    });
    expect(t2.memoryAppendix).not.toBeNull();
    expect(t2.memoryAppendix).not.toContain(MEMORY_DIRECTIVE_INSTRUCTION);
    expect(t2.memoryAppendix).toContain('<global_memory lines="2" max_lines="200">');
    expect(t2.memoryAppendix).toContain('- Rule 2');
    expect(t2.responseFormatAppendix).toBeNull();
  });

  it('re-delivers full appendices on session change, forceFull, or reset', () => {
    const dedupe = new SessionAppendixDeduplicator();
    const memory = '<global_memory>\n- Rule\n</global_memory>';

    dedupe.resolve({ sessionKey: 'sess-1', memoryText: memory, responseFormatText: 'ui' }).commit();

    // Uncommitted failed turn does not poison session state; forceFull delivers full appendices
    const forced = dedupe.resolve({
      sessionKey: 'sess-1',
      forceFull: true,
      memoryText: memory,
      responseFormatText: 'ui',
    });
    expect(forced.memoryAppendix).toBe(memory);
    expect(forced.responseFormatAppendix).toBe('ui');

    // New session key delivers full appendices
    const nextSession = dedupe.resolve({
      sessionKey: 'sess-2',
      memoryText: memory,
      responseFormatText: 'ui',
    });
    expect(nextSession.memoryAppendix).toBe(memory);
    expect(nextSession.responseFormatAppendix).toBe('ui');
    nextSession.commit();

    dedupe.reset();
    const afterReset = dedupe.resolve({
      sessionKey: 'sess-2',
      memoryText: memory,
      responseFormatText: 'ui',
    });
    expect(afterReset.memoryAppendix).toBe(memory);
    expect(afterReset.responseFormatAppendix).toBe('ui');
  });

  it('does not suppress turn 2 when turn 1 never received a confirmed session key', () => {
    const dedupe = new SessionAppendixDeduplicator();
    const first = dedupe.resolve({
      sessionKey: null,
      memoryText: 'mem',
      responseFormatText: 'ui',
    });
    first.commit(null);

    const second = dedupe.resolve({
      sessionKey: null,
      memoryText: 'mem',
      responseFormatText: 'ui',
    });
    expect(second.memoryAppendix).toBe('mem');
    expect(second.responseFormatAppendix).toBe('ui');
  });

  it('deduplicates constitutionText within an active session and re-delivers on update', () => {
    const dedupe = new SessionAppendixDeduplicator();
    const constV1 = '<agent_constitution folder="Agent" hash="aaa"><soul>V1</soul></agent_constitution>';
    const constV2 = '<agent_constitution folder="Agent" hash="bbb"><soul>V2</soul></agent_constitution>';

    const t1 = dedupe.resolve({
      sessionKey: 'sess-c',
      memoryText: null,
      responseFormatText: null,
      constitutionText: constV1,
    });
    expect(t1.constitutionAppendix).toBe(constV1);
    t1.commit('sess-c');

    const t2 = dedupe.resolve({
      sessionKey: 'sess-c',
      memoryText: null,
      responseFormatText: null,
      constitutionText: constV1,
    });
    expect(t2.constitutionAppendix).toBeNull();

    const t3 = dedupe.resolve({
      sessionKey: 'sess-c',
      memoryText: null,
      responseFormatText: null,
      constitutionText: constV2,
    });
    expect(t3.constitutionAppendix).toBe(constV2);
  });

  it('deduplicates userPreferencesText within an active session and re-delivers on update', () => {
    const dedupe = new SessionAppendixDeduplicator();
    const prefsV1 = '## User Context\n\nYou are collaborating with **零五**.';
    const prefsV2 = '## User Context\n\nYou are collaborating with **伍一帆**.';

    const t1 = dedupe.resolve({
      sessionKey: 'sess-p',
      memoryText: null,
      userPreferencesText: prefsV1,
    });
    expect(t1.userPreferencesAppendix).toBe(prefsV1);
    t1.commit('sess-p');

    const t2 = dedupe.resolve({
      sessionKey: 'sess-p',
      memoryText: null,
      userPreferencesText: prefsV1,
    });
    expect(t2.userPreferencesAppendix).toBeNull();

    const t3 = dedupe.resolve({
      sessionKey: 'sess-p',
      memoryText: null,
      userPreferencesText: prefsV2,
    });
    expect(t3.userPreferencesAppendix).toBe(prefsV2);
  });
});
