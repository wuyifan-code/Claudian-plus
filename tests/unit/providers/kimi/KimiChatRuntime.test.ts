import type { AcpRequestPermissionRequest } from '@/providers/acp';
import { registerBuiltInProviders } from '@/providers/index';
import { KimiChatRuntime } from '@/providers/kimi/runtime/KimiChatRuntime';

function createMockPlugin(settings: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}): any {
  return {
    app: {
      vault: {
        adapter: {
          basePath: '/tmp/kimi-vault',
        },
      },
    },
    getConsciousnessInjectionText: jest.fn().mockResolvedValue(null),
    getMemoryInjectionText: jest.fn().mockResolvedValue(null),
    getResolvedProviderCliPath: jest.fn().mockResolvedValue('/usr/local/bin/kimi'),
    getResponseFormatInjectionText: jest.fn().mockResolvedValue(null),
    settings: {
      permissionMode: 'normal',
      ...settings,
    },
    manifest: { version: '0.0.0-test' },
    ...overrides,
  };
}

function createPermissionRequest(
  options: AcpRequestPermissionRequest['options'] = [
    { kind: 'allow_once', name: 'Allow once', optionId: 'allow-now' },
    { kind: 'allow_always', name: 'Always allow', optionId: 'allow-always' },
    { kind: 'reject_once', name: 'Deny', optionId: 'deny-now' },
  ],
): AcpRequestPermissionRequest {
  return {
    options,
    sessionId: 'session-1',
    toolCall: {
      kind: 'other',
      rawInput: { command: 'ls' },
      title: 'Shell',
      toolCallId: 'tool-1',
    },
  };
}

describe('KimiChatRuntime', () => {
  beforeAll(() => {
    registerBuiltInProviders();
  });

  it('auto-approves with allow-once in YOLO mode without invoking the approval callback', async () => {
    const runtime = new KimiChatRuntime(createMockPlugin({ permissionMode: 'yolo' }));
    const approvalCallback = jest.fn();
    runtime.setApprovalCallback(approvalCallback);

    await expect((runtime as any).handlePermissionRequest(createPermissionRequest())).resolves.toEqual({
      outcome: {
        optionId: 'allow-now',
        outcome: 'selected',
      },
    });
    expect(approvalCallback).not.toHaveBeenCalled();
  });

  it('falls back to allow-always when YOLO has no allow-once option', async () => {
    const runtime = new KimiChatRuntime(createMockPlugin({ permissionMode: 'yolo' }));

    await expect((runtime as any).handlePermissionRequest(createPermissionRequest([
      { kind: 'allow_always', name: 'Always allow', optionId: 'allow-always' },
      { kind: 'reject_once', name: 'Deny', optionId: 'deny-now' },
    ]))).resolves.toEqual({
      outcome: {
        optionId: 'allow-always',
        outcome: 'selected',
      },
    });
  });

  it('keeps the approval callback flow in Safe mode', async () => {
    const runtime = new KimiChatRuntime(createMockPlugin());
    const approvalCallback = jest.fn().mockResolvedValue('allow');
    runtime.setApprovalCallback(approvalCallback);

    await expect((runtime as any).handlePermissionRequest(createPermissionRequest())).resolves.toEqual({
      outcome: {
        optionId: 'allow-now',
        outcome: 'selected',
      },
    });
    expect(approvalCallback).toHaveBeenCalledTimes(1);
  });

  it('injects global memory inside <system_context> on Kimi prompt blocks', async () => {
    const plugin = createMockPlugin(
      {
        providerConfigs: {
          kimi: { enabled: true },
        },
      },
      {
        getMemoryInjectionText: jest.fn().mockResolvedValue(
          '<global_memory path="~/.claudian-plus/MEMORY.md">\n- Answer in Chinese.\n</global_memory>',
        ),
      },
    );
    const runtime = new KimiChatRuntime(plugin);
    const promptSpy = jest.fn().mockResolvedValue({ userMessageId: 'u-kimi-1' });
    jest.spyOn(runtime, 'ensureReady').mockResolvedValue(true);
    jest.spyOn(runtime as any, 'applySelectedModel').mockResolvedValue(undefined);
    (runtime as any).ready = true;
    (runtime as any).sessionId = 'kimi-session-1';
    (runtime as any).connection = { prompt: promptSpy };

    const turn = runtime.prepareTurn({ text: 'Check repo' });
    const chunks: unknown[] = [];
    for await (const chunk of runtime.query(turn)) {
      chunks.push(chunk);
    }

    expect(chunks).toContainEqual({ type: 'done' });
    expect(turn.request.text).toBe('Check repo');
    expect(turn.prompt).not.toContain('<system_context>');
    expect(promptSpy).toHaveBeenCalledTimes(1);
    const promptBlocks = promptSpy.mock.calls[0][0].prompt as Array<{ type: string; text?: string }>;
    const textPayload = promptBlocks.map(block => block.text ?? '').join('\n');
    expect(textPayload).toContain('<system_context>');
    expect(textPayload).toContain('<global_memory path="~/.claudian-plus/MEMORY.md">');
    expect(textPayload).toContain('Check repo');
  });

  it('omits unchanged memory and response format appendices on subsequent turns of the same Kimi session', async () => {
    const plugin = createMockPlugin(
      {
        providerConfigs: {
          kimi: { enabled: true },
        },
      },
      {
        getMemoryInjectionText: jest.fn().mockResolvedValue(
          '<global_memory path="~/.claudian-plus/MEMORY.md">\n- Answer in Chinese.\n</global_memory>',
        ),
        getResponseFormatInjectionText: jest.fn().mockResolvedValue(
          '## Response form\nUse claudian-ui when helpful.',
        ),
      },
    );
    const runtime = new KimiChatRuntime(plugin);
    const promptSpy = jest.fn().mockResolvedValue({ userMessageId: 'u-kimi-2' });
    jest.spyOn(runtime, 'ensureReady').mockResolvedValue(true);
    jest.spyOn(runtime as any, 'applySelectedModel').mockResolvedValue(undefined);
    (runtime as any).ready = true;
    (runtime as any).sessionId = 'kimi-session-dedupe';
    (runtime as any).connection = { prompt: promptSpy };

    for await (const chunk of runtime.query(runtime.prepareTurn({ text: 'Turn 1' }))) {
      void chunk;
    }
    for await (const chunk of runtime.query(runtime.prepareTurn({ text: 'Turn 2' }))) {
      void chunk;
    }

    expect(promptSpy).toHaveBeenCalledTimes(2);
    const firstText = (promptSpy.mock.calls[0][0].prompt as Array<{ text?: string }>).map(b => b.text ?? '').join('\n');
    const secondText = (promptSpy.mock.calls[1][0].prompt as Array<{ text?: string }>).map(b => b.text ?? '').join('\n');
    expect(firstText).toContain('<system_context>');
    expect(secondText).not.toContain('<system_context>');
    expect(secondText).toBe('Turn 2');
  });

  it('injects userName and systemPrompt into Kimi prompt blocks with memory precedence and deduplicates across turns', async () => {
    const plugin = createMockPlugin(
      {
        userName: '零五',
        systemPrompt: 'Prefer concise Chinese answers.',
        providerConfigs: {
          kimi: { enabled: true },
        },
      },
      {
        getMemoryInjectionText: jest.fn().mockResolvedValue(
          '<global_memory path="~/.claudian-plus/MEMORY.md">\n我叫伍一帆\n</global_memory>',
        ),
      },
    );
    const runtime = new KimiChatRuntime(plugin);
    const promptSpy = jest.fn().mockResolvedValue({ userMessageId: 'u-kimi-pref' });
    jest.spyOn(runtime, 'ensureReady').mockResolvedValue(true);
    jest.spyOn(runtime as any, 'applySelectedModel').mockResolvedValue(undefined);
    (runtime as any).ready = true;
    (runtime as any).sessionId = 'kimi-session-pref';
    (runtime as any).connection = { prompt: promptSpy };

    for await (const chunk of runtime.query(runtime.prepareTurn({ text: 'Who am I?' }))) {
      void chunk;
    }
    for await (const chunk of runtime.query(runtime.prepareTurn({ text: 'Follow up' }))) {
      void chunk;
    }

    const firstText = (promptSpy.mock.calls[0][0].prompt as Array<{ text?: string }>).map(b => b.text ?? '').join('\n');
    const secondText = (promptSpy.mock.calls[1][0].prompt as Array<{ text?: string }>).map(b => b.text ?? '').join('\n');
    expect(firstText).toContain('## User Context');
    expect(firstText).toContain('**零五**');
    expect(firstText).toContain('## Custom Instructions');
    expect(firstText).toContain('Prefer concise Chinese answers.');
    expect(firstText.indexOf('## User Context')).toBeLessThan(firstText.indexOf('<global_memory'));
    expect(secondText).not.toContain('## User Context');
    expect(secondText).not.toContain('## Custom Instructions');
  });
});
