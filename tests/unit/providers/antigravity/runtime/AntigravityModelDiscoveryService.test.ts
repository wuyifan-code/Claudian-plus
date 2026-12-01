import { EventEmitter } from 'events';
import { PassThrough } from 'stream';

import type { ProviderHost } from '@/core/providers/ProviderHost';
import type { SubprocessRunner } from '@/core/runtime/SubprocessRunner';
import { AntigravityModelDiscoveryService } from '@/providers/antigravity/runtime/AntigravityModelDiscoveryService';
import type { AntigravitySubprocessLaunchSpec } from '@/providers/antigravity/runtime/AntigravitySubprocess';

interface FakeProcessSpec {
  onStart(proc: FakeSubprocess): void;
}

class FakeSubprocess extends EventEmitter {
  public readonly stdin = new PassThrough();
  public readonly stdout = new PassThrough();
  public readonly stderr = new PassThrough();
  public shutdownCalls = 0;
  private alive = true;
  private closeListeners = new Set<(err?: Error) => void>();
  private stderrText = '';

  constructor(
    public readonly launchSpec: AntigravitySubprocessLaunchSpec,
    private readonly behavior: FakeProcessSpec,
  ) {
    super();
    this.stderr.on('data', (chunk: Buffer | string) => {
      this.stderrText += Buffer.isBuffer(chunk) ? chunk.toString('utf-8') : String(chunk);
    });
  }

  start(): void {
    queueMicrotask(() => this.behavior.onStart(this));
  }

  onClose(listener: (err?: Error) => void): () => void {
    this.closeListeners.add(listener);
    return () => this.closeListeners.delete(listener);
  }

  getStderrSnapshot(): string {
    return this.stderrText.trim();
  }

  isAlive(): boolean {
    return this.alive;
  }

  finish(error?: Error): void {
    this.alive = false;
    this.stdout.end();
    this.stderr.end();
    for (const listener of this.closeListeners) {
      listener(error);
    }
  }

  async shutdown(): Promise<void> {
    this.shutdownCalls += 1;
    if (this.alive) {
      this.finish();
    }
  }
}

function createPlugin(overrides: Record<string, unknown> = {}): ProviderHost {
  return {
    app: { vault: { adapter: { basePath: 'D:\\Vault' } } },
    settings: {
      providerConfigs: {
        antigravity: {
          enabled: true,
          environmentVariables: 'CUSTOM_AGY_TOKEN=secret',
          ...overrides,
        },
      },
    },
    getResolvedProviderCliPath: jest.fn().mockResolvedValue('C:\\Users\\user\\AppData\\Local\\agy\\bin\\agy.EXE'),
    getActiveEnvironmentVariables: jest.fn(() => 'SHARED_VAR=from-shared'),
  } as unknown as ProviderHost;
}

describe('AntigravityModelDiscoveryService', () => {
  it('parses primary `agy models` TSV output and passes provider/active environment', async () => {
    const specs: AntigravitySubprocessLaunchSpec[] = [];
    const plugin = createPlugin();

    const service = new AntigravityModelDiscoveryService(plugin, {
      subprocessFactory: (spec) => {
        specs.push(spec);
        return new FakeSubprocess(spec, {
          onStart: (proc) => {
            proc.stdout.write([
              'Fetching available models...',
              'gemini-4-argon-medium\tGemini 4 Argon (Medium)',
              'gemini-4-argon-high\tGemini 4 Argon (High)',
              'gemini-4-hydrogen-xhigh\tGemini 4 Hydrogen (XHigh)',
              'gemini-4-hydrogen-low\tGemini 4 Hydrogen (Low)',
              'gpt-oss-120b-medium\tGPT-OSS 120B (Medium)',
            ].join('\n'));
            proc.finish();
          },
        }) as unknown as SubprocessRunner;
      },
    });

    const result = await service.discoverModels();

    expect(specs).toHaveLength(1);
    expect(specs[0].args).toEqual(['models']);
    expect(specs[0].env.CUSTOM_AGY_TOKEN).toBe('secret');
    expect(specs[0].env.SHARED_VAR).toBe('from-shared');
    expect(result.kind).toBe('completed');
    expect(result.diagnostics).toBeUndefined();
    expect(result.models).toEqual([
      { rawId: 'gemini-4-argon-medium', label: 'Gemini 4 Argon (Medium)' },
      { rawId: 'gemini-4-argon-high', label: 'Gemini 4 Argon (High)' },
      { rawId: 'gemini-4-hydrogen-xhigh', label: 'Gemini 4 Hydrogen (XHigh)' },
      { rawId: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
      { rawId: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' },
    ]);
  });

  it('falls back to `agy acp --stdio` and inspects per-model thought_level ladders when `agy models` emits no parseable rows', async () => {
    const specs: AntigravitySubprocessLaunchSpec[] = [];
    const acpRequests: Array<{ id?: number; method: string; params?: Record<string, unknown> }> = [];
    const plugin = createPlugin();

    const service = new AntigravityModelDiscoveryService(plugin, {
      subprocessFactory: (spec) => {
        specs.push(spec);
        if (spec.args[0] === 'models') {
          return new FakeSubprocess(spec, {
            onStart: (proc) => {
              proc.stdout.write('│ Model │ Label │\n');
              proc.finish();
            },
          }) as unknown as SubprocessRunner;
        }

        return new FakeSubprocess(spec, {
          onStart: (proc) => {
            let buffer = '';
            proc.stdin.on('data', (chunk: Buffer | string) => {
              buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf-8') : String(chunk);
              const lines = buffer.split('\n');
              buffer = lines.pop() ?? '';
              for (const line of lines) {
                if (!line.trim()) continue;
                const msg = JSON.parse(line);
                acpRequests.push(msg);
                if (msg.method === 'initialize') {
                  proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } })}\n`);
                } else if (msg.method === 'session/new') {
                  proc.stdout.write(`${JSON.stringify({
                    jsonrpc: '2.0',
                    id: msg.id,
                    result: {
                      sessionId: 'acp-sess-1',
                      models: {
                        currentModelId: 'gemini-4-argon',
                        availableModels: [
                          { modelId: 'gemini-4-argon', name: 'Gemini 4 Argon' },
                          { modelId: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' },
                          { modelId: 'gpt-oss-120b-medium', name: 'GPT-OSS 120B (Medium)' },
                        ],
                      },
                      configOptions: [
                        {
                          id: 'thought_level',
                          category: 'thought_level',
                          currentValue: 'medium',
                          options: [
                            { value: 'low', name: 'Low' },
                            { value: 'medium', name: 'Medium' },
                            { value: 'high', name: 'High' },
                          ],
                        },
                      ],
                    },
                  })}\n`);
                } else if (msg.method === 'session/set_config_option') {
                  const value = msg.params?.value;
                  const configOptions = value === 'gemini-4-hydrogen'
                    ? [{
                        id: 'thought_level',
                        category: 'thought_level',
                        currentValue: 'medium',
                        options: [
                          { value: 'low', name: 'Low' },
                          { value: 'medium', name: 'Medium' },
                          { value: 'high', name: 'High' },
                          { value: 'xhigh', name: 'Extra' },
                        ],
                      }]
                    : [];
                  proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { configOptions } })}\n`);
                } else if (msg.method === 'session/close') {
                  proc.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} })}\n`);
                  proc.finish();
                }
              }
            });
          },
        }) as unknown as SubprocessRunner;
      },
    });

    const result = await service.discoverModels();

    expect(specs.map(s => s.args)).toEqual([['models'], ['acp', '--stdio']]);
    expect(acpRequests.map(r => r.method)).toEqual([
      'initialize',
      'session/new',
      'session/set_config_option',
      'session/set_config_option',
      'session/close',
    ]);
    expect(result.kind).toBe('completed');
    expect(result.diagnostics).toBeUndefined();
    expect(result.models).toEqual([
      {
        rawId: 'gemini-4-argon',
        label: 'Gemini 4 Argon',
        supportedReasoningEfforts: ['low', 'medium', 'high'],
        defaultReasoningEffort: 'medium',
      },
      {
        rawId: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen',
        supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh'],
        defaultReasoningEffort: 'medium',
      },
      {
        rawId: 'gpt-oss-120b-medium',
        label: 'GPT-OSS 120B (Medium)',
        supportedReasoningEfforts: [],
      },
    ]);
  });

  it('returns diagnostics without launching ACP when CLI binary cannot be resolved', async () => {
    const subprocessFactory = jest.fn();
    const plugin = {
      ...createPlugin(),
      getResolvedProviderCliPath: jest.fn().mockResolvedValue(null),
    } as unknown as ProviderHost;

    const service = new AntigravityModelDiscoveryService(plugin, { subprocessFactory });
    const result = await service.discoverModels();

    expect(subprocessFactory).not.toHaveBeenCalled();
    expect(result.kind).toBe('completed');
    expect(result.models).toEqual([]);
    expect(result.diagnostics).toMatch(/agy/i);
  });

  it('returns skipped immediately when aborted before starting', async () => {
    const subprocessFactory = jest.fn();
    const controller = new AbortController();
    controller.abort();

    const service = new AntigravityModelDiscoveryService(createPlugin(), { subprocessFactory });
    const result = await service.discoverModels(controller.signal);

    expect(subprocessFactory).not.toHaveBeenCalled();
    expect(result).toEqual({ kind: 'skipped', models: [] });
  });
});
