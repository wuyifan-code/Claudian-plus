import type { ProviderHost } from '../../../core/providers/ProviderHost';
import type { ProviderCliResolver } from '../../../core/providers/types';
import type { SubprocessRunner } from '../../../core/runtime/SubprocessRunner';
import { getVaultPath } from '../../../utils/path';
import {
  type AntigravityDiscoveredModel,
  type AntigravityReasoningEffort,
  normalizeAntigravityReasoningEffort,
  parseAntigravityCliModelsOutput,
} from '../models';
import { getAntigravityProviderSettings } from '../settings';
import { buildAntigravitySubprocessEnvAsync } from './antigravityEnv';
import { ANTIGRAVITY_PROVIDER_ID } from './AntigravityLaunchSpec';
import { AntigravitySubprocess, type AntigravitySubprocessLaunchSpec } from './AntigravitySubprocess';

const DEFAULT_CLI_MODELS_TIMEOUT_MS = 20_000;
const DEFAULT_ACP_DISCOVERY_TIMEOUT_MS = 20_000;
const MAX_CLI_STDOUT_BYTES = 512 * 1024;
const MAX_ACP_MODELS_TO_INSPECT = 24;

export interface AntigravityModelDiscoveryResult {
  kind: 'completed' | 'skipped';
  models: AntigravityDiscoveredModel[];
  diagnostics?: string;
}

export interface AntigravityModelDiscoveryServiceLike {
  discoverModels(signal?: AbortSignal): Promise<AntigravityModelDiscoveryResult>;
}

export interface AntigravityModelDiscoveryOptions {
  cliResolver?: ProviderCliResolver;
  subprocessFactory?: (spec: AntigravitySubprocessLaunchSpec) => SubprocessRunner;
  cliTimeoutMs?: number;
  acpTimeoutMs?: number;
}

interface AcpThoughtLevelInfo {
  supportedReasoningEfforts: AntigravityReasoningEffort[];
  defaultReasoningEffort?: AntigravityReasoningEffort;
}

interface AcpSessionNewResult {
  sessionId?: unknown;
  models?: {
    currentModelId?: unknown;
    availableModels?: Array<{
      modelId?: unknown;
      name?: unknown;
      description?: unknown;
    }>;
  };
  configOptions?: unknown;
}

/**
 * Discovers live models from `agy` via:
 *   1. `agy models` tab-separated output (`<rawId>\t<label>`), falling back to
 *   2. `agy acp --stdio` (`initialize` -> `session/new` -> per-model
 *      `thought_level` lookup -> `session/close`) when `agy models` emits no
 *      parseable rows.
 */
export class AntigravityModelDiscoveryService implements AntigravityModelDiscoveryServiceLike {
  private readonly subprocessFactory: (spec: AntigravitySubprocessLaunchSpec) => SubprocessRunner;
  private readonly cliTimeoutMs: number;
  private readonly acpTimeoutMs: number;
  private readonly cliResolver?: ProviderCliResolver;

  constructor(
    private readonly plugin: ProviderHost,
    options: AntigravityModelDiscoveryOptions = {},
  ) {
    this.cliResolver = options.cliResolver;
    this.subprocessFactory = options.subprocessFactory
      ?? ((spec) => new AntigravitySubprocess(spec));
    this.cliTimeoutMs = options.cliTimeoutMs ?? DEFAULT_CLI_MODELS_TIMEOUT_MS;
    this.acpTimeoutMs = options.acpTimeoutMs ?? DEFAULT_ACP_DISCOVERY_TIMEOUT_MS;
  }

  async discoverModels(signal?: AbortSignal): Promise<AntigravityModelDiscoveryResult> {
    if (signal?.aborted) {
      return { kind: 'skipped', models: [] };
    }

    const settingsBag = this.plugin.settings as Record<string, unknown>;
    const antigravitySettings = getAntigravityProviderSettings(settingsBag);
    const cliCommand = (this.cliResolver
      ? await Promise.resolve(this.cliResolver.resolveFromSettings(settingsBag))
      : null)
      ?? (await this.plugin.getResolvedProviderCliPath(ANTIGRAVITY_PROVIDER_ID));

    if (signal?.aborted) {
      return { kind: 'skipped', models: [] };
    }

    if (!cliCommand) {
      return {
        kind: 'completed',
        models: [],
        diagnostics: 'Antigravity CLI (`agy`) path could not be resolved.',
      };
    }

    const cwd = getVaultPath(this.plugin.app) ?? process.cwd();
    const env = await buildAntigravitySubprocessEnvAsync(this.plugin, antigravitySettings.environmentVariables);

    const cliResult = await this.discoverViaCliModels(cliCommand, cwd, env, signal);
    if (cliResult.aborted || signal?.aborted) {
      return { kind: 'skipped', models: [] };
    }
    if (cliResult.models.length > 0) {
      return { kind: 'completed', models: cliResult.models };
    }
    if (cliResult.hardFailure) {
      return {
        kind: 'completed',
        models: [],
        diagnostics: cliResult.diagnostics ?? 'Failed to execute `agy models`.',
      };
    }

    const acpResult = await this.discoverViaAcp(cliCommand, cwd, env, signal);
    if (acpResult.aborted || signal?.aborted) {
      return { kind: 'skipped', models: [] };
    }
    if (acpResult.models.length > 0) {
      return { kind: 'completed', models: acpResult.models };
    }

    return {
      kind: 'completed',
      models: [],
      diagnostics: acpResult.diagnostics
        ?? cliResult.diagnostics
        ?? 'Antigravity CLI returned no models.',
    };
  }

  private async discoverViaCliModels(
    command: string,
    cwd: string,
    env: NodeJS.ProcessEnv,
    signal?: AbortSignal,
  ): Promise<{
    models: AntigravityDiscoveredModel[];
    aborted: boolean;
    hardFailure: boolean;
    diagnostics?: string;
  }> {
    let subprocess: SubprocessRunner;
    try {
      subprocess = this.subprocessFactory({ command, args: ['models'], cwd, env });
    } catch (error) {
      return {
        models: [],
        aborted: false,
        hardFailure: true,
        diagnostics: error instanceof Error ? error.message : 'Failed to create Antigravity CLI process.',
      };
    }

    return new Promise((resolve) => {
      let stdoutBuffer = '';
      let settled = false;
      let timedOut = false;

      const finish = (
        payload: {
          models: AntigravityDiscoveredModel[];
          aborted: boolean;
          hardFailure: boolean;
          diagnostics?: string;
        },
      ) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        unsubscribeClose();
        resolve(payload);
      };

      const onAbort = () => {
        void subprocess.shutdown();
        finish({ models: [], aborted: true, hardFailure: false });
      };

      if (signal?.aborted) {
        finish({ models: [], aborted: true, hardFailure: false });
        return;
      }
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = window.setTimeout(() => {
        timedOut = true;
        void subprocess.shutdown();
        const parsed = parseAntigravityCliModelsOutput(stdoutBuffer);
        finish({
          models: parsed,
          aborted: false,
          hardFailure: parsed.length === 0,
          diagnostics: 'Timed out waiting for `agy models`.',
        });
      }, this.cliTimeoutMs);

      const unsubscribeClose = subprocess.onClose((error) => {
        if (signal?.aborted) {
          finish({ models: [], aborted: true, hardFailure: false });
          return;
        }
        if (timedOut) {
          return;
        }
        const parsed = parseAntigravityCliModelsOutput(stdoutBuffer);
        if (parsed.length > 0 && !error) {
          finish({ models: parsed, aborted: false, hardFailure: false });
          return;
        }
        const stderr = subprocess.getStderrSnapshot();
        const isSpawnError = Boolean(error && /spawn|ENOENT|EACCES|not found/i.test(error.message));
        finish({
          models: parsed,
          aborted: false,
          hardFailure: isSpawnError,
          diagnostics: stderr || error?.message || undefined,
        });
      });

      subprocess.start();
      subprocess.stdout.on('data', (chunk: Buffer | string) => {
        const text = Buffer.isBuffer(chunk) ? chunk.toString('utf-8') : String(chunk);
        if (stdoutBuffer.length < MAX_CLI_STDOUT_BYTES) {
          stdoutBuffer += text.slice(0, MAX_CLI_STDOUT_BYTES - stdoutBuffer.length);
        }
      });
      try {
        subprocess.stdin.end();
      } catch {
        // Ignore writable stream errors if spawn fails synchronously.
      }
    });
  }

  private async discoverViaAcp(
    command: string,
    cwd: string,
    env: NodeJS.ProcessEnv,
    signal?: AbortSignal,
  ): Promise<{
    models: AntigravityDiscoveredModel[];
    aborted: boolean;
    diagnostics?: string;
  }> {
    let subprocess: SubprocessRunner;
    try {
      subprocess = this.subprocessFactory({ command, args: ['acp', '--stdio'], cwd, env });
    } catch (error) {
      return {
        models: [],
        aborted: false,
        diagnostics: error instanceof Error ? error.message : 'Failed to start `agy acp --stdio`.',
      };
    }

    const pending = new Map<number, {
      resolve: (value: unknown) => void;
      reject: (reason: Error) => void;
    }>();
    let nextId = 1;
    let lineBuffer = '';
    let settled = false;
    let timedOut = false;

    const rejectAllPending = (error: Error) => {
      for (const entry of pending.values()) {
        entry.reject(error);
      }
      pending.clear();
    };

    const onAbort = () => {
      rejectAllPending(new Error('Aborted'));
      void subprocess.shutdown();
    };

    if (signal?.aborted) {
      return { models: [], aborted: true };
    }
    signal?.addEventListener('abort', onAbort, { once: true });

    const timer = window.setTimeout(() => {
      timedOut = true;
      rejectAllPending(new Error('Timed out waiting for `agy acp --stdio`.'));
      void subprocess.shutdown();
    }, this.acpTimeoutMs);

    const unsubscribeClose = subprocess.onClose((error) => {
      if (!settled) {
        const reason = error?.message
          || subprocess.getStderrSnapshot()
          || 'Antigravity ACP exited unexpectedly.';
        rejectAllPending(new Error(reason));
      }
    });

    const request = <T>(method: string, params: Record<string, unknown>): Promise<T> => {
      if (signal?.aborted) {
        return Promise.reject(new Error('Aborted'));
      }
      if (timedOut) {
        return Promise.reject(new Error('Timed out waiting for `agy acp --stdio`.'));
      }
      const id = nextId++;
      return new Promise<T>((resolve, reject) => {
        pending.set(id, {
          resolve: (value) => resolve(value as T),
          reject,
        });
        try {
          subprocess.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
        } catch (error) {
          pending.delete(id);
          reject(error instanceof Error ? error : new Error('Failed to write to ACP stdin.'));
        }
      });
    };

    try {
      subprocess.start();
      subprocess.stdout.on('data', (chunk: Buffer | string) => {
        lineBuffer += Buffer.isBuffer(chunk) ? chunk.toString('utf-8') : String(chunk);
        const lines = lineBuffer.split(/\r?\n/);
        lineBuffer = lines.pop() ?? '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          let msg: { id?: unknown; result?: unknown; error?: { message?: unknown } };
          try {
            msg = JSON.parse(trimmed) as { id?: unknown; result?: unknown; error?: { message?: unknown } };
          } catch {
            continue;
          }
          if (typeof msg.id !== 'number') {
            continue;
          }
          const waiter = pending.get(msg.id);
          if (!waiter) continue;
          pending.delete(msg.id);
          if (msg.error) {
            const msgText = typeof msg.error.message === 'string'
              ? msg.error.message
              : 'Antigravity ACP returned an error.';
            waiter.reject(new Error(msgText));
          } else {
            waiter.resolve(msg.result);
          }
        }
      });

      await request('initialize', { protocolVersion: 1, clientCapabilities: {} });
      const sessionResult = await request<AcpSessionNewResult>('session/new', {
        cwd,
        mcpServers: [],
      });

      const sessionId = typeof sessionResult?.sessionId === 'string' ? sessionResult.sessionId : '';
      const rawAvailable = Array.isArray(sessionResult?.models?.availableModels)
        ? sessionResult.models.availableModels
        : [];
      const currentModelId = typeof sessionResult?.models?.currentModelId === 'string'
        ? sessionResult.models.currentModelId
        : '';

      const effortByModelId = new Map<string, AcpThoughtLevelInfo>();
      if (currentModelId) {
        effortByModelId.set(currentModelId, extractAcpThoughtLevel(sessionResult?.configOptions));
      }

      if (sessionId) {
        let probed = 0;
        for (const item of rawAvailable) {
          if (signal?.aborted || timedOut || probed >= MAX_ACP_MODELS_TO_INSPECT) {
            break;
          }
          const modelId = typeof item?.modelId === 'string' ? item.modelId.trim() : '';
          if (!modelId || effortByModelId.has(modelId)) {
            continue;
          }
          probed += 1;
          try {
            const setResult = await request<{ configOptions?: unknown }>('session/set_config_option', {
              sessionId,
              configId: 'model',
              value: modelId,
            });
            effortByModelId.set(modelId, extractAcpThoughtLevel(setResult?.configOptions));
          } catch {
            // Keep basic model entry even if probing a model's thought_level fails.
          }
        }

        try {
          await request('session/close', { sessionId });
        } catch {
          // Best-effort ACP session close.
        }
      }

      const discovered: AntigravityDiscoveredModel[] = [];
      for (const item of rawAvailable) {
        const rawId = typeof item?.modelId === 'string' ? item.modelId.trim() : '';
        if (!rawId) continue;
        const label = typeof item?.name === 'string' && item.name.trim()
          ? item.name.trim()
          : rawId;
        const description = typeof item?.description === 'string' && item.description.trim()
          ? item.description.trim()
          : undefined;
        const effortInfo = effortByModelId.get(rawId);

        discovered.push({
          rawId,
          label,
          ...(description ? { description } : {}),
          ...(effortInfo
            ? {
                supportedReasoningEfforts: effortInfo.supportedReasoningEfforts,
                ...(effortInfo.defaultReasoningEffort
                  ? { defaultReasoningEffort: effortInfo.defaultReasoningEffort }
                  : {}),
              }
            : {}),
        });
      }

      settled = true;
      return { models: discovered, aborted: false };
    } catch (error) {
      settled = true;
      if (signal?.aborted) {
        return { models: [], aborted: true };
      }
      const message = error instanceof Error ? error.message : 'Antigravity ACP discovery failed.';
      return { models: [], aborted: false, diagnostics: message };
    } finally {
      settled = true;
      window.clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      unsubscribeClose();
      try {
        subprocess.stdin.end();
      } catch {
        // Best-effort stdin close.
      }
      void subprocess.shutdown();
    }
  }
}

function extractAcpThoughtLevel(configOptions: unknown): AcpThoughtLevelInfo {
  if (!Array.isArray(configOptions)) {
    return { supportedReasoningEfforts: [] };
  }

  const thoughtOption = configOptions.find((opt) => {
    if (!opt || typeof opt !== 'object') return false;
    const candidate = opt as { id?: unknown; category?: unknown };
    return candidate.category === 'thought_level' || candidate.id === 'thought_level';
  }) as {
    currentValue?: unknown;
    options?: Array<{ value?: unknown }>;
  } | undefined;

  if (!thoughtOption || !Array.isArray(thoughtOption.options)) {
    return { supportedReasoningEfforts: [] };
  }

  const levels: AntigravityReasoningEffort[] = [];
  for (const option of thoughtOption.options) {
    const level = normalizeAntigravityReasoningEffort(option?.value);
    if (level && !levels.includes(level)) {
      levels.push(level);
    }
  }

  const normalizedDefault = normalizeAntigravityReasoningEffort(thoughtOption.currentValue);
  const defaultReasoningEffort = normalizedDefault && levels.includes(normalizedDefault)
    ? normalizedDefault
    : undefined;

  return {
    supportedReasoningEfforts: levels,
    ...(defaultReasoningEffort ? { defaultReasoningEffort } : {}),
  };
}
