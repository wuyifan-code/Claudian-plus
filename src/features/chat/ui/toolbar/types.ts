import type {
  ProviderCapabilities,
  ProviderChatUIConfig,
} from '../../../../core/providers/types';
import type { SandboxMode } from '../../../../core/types/settings';
import { feedbackBus } from '../../../../shared/feedback/FeedbackBus';

export interface ElectronOpenDialogResult {
  canceled: boolean;
  filePaths: string[];
}

export interface ElectronRemoteApi {
  dialog: {
    showOpenDialog(options: { properties: string[]; title: string }): Promise<ElectronOpenDialogResult>;
  };
}

export function runToolbarAction(action: () => Promise<void>, failureMessage: string): void {
  void action().catch(() => {
    feedbackBus.retryable('toolbar.action.failed', failureMessage, action);
  });
}

/** Narrows the settings bag's index signature into the context-limit record. */
export function resolveContextLimitBag(value: unknown): Record<string, number> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, number>
    : undefined;
}

export interface ToolbarSettings {
  model: string;
  thinkingBudget: string;
  effortLevel: string;
  serviceTier: string;
  permissionMode: string;
  [key: string]: unknown;
}

export interface ToolbarCallbacks {
  onModelChange: (model: string) => Promise<void>;
  onModeChange: (mode: string) => Promise<void>;
  onThinkingBudgetChange: (budget: string) => Promise<void>;
  onEffortLevelChange: (effort: string) => Promise<void>;
  onServiceTierChange: (serviceTier: string) => Promise<void>;
  onPermissionModeChange: (mode: string) => Promise<void>;
  /** Persists the sandbox axis; the selector is hidden when omitted. */
  onSandboxModeChange?: (mode: SandboxMode) => Promise<void>;
  /** Persists a context capacity for the active model; `null` clears the pin. Omit to keep the meter read-only. */
  onContextWindowChange?: (tokens: number | null) => Promise<void>;
  onSend?: () => void;
  canSend?: () => boolean;
  onInterrupt?: () => void;
  isStreaming?: () => boolean;
  getSettings: () => ToolbarSettings;
  getEnvironmentVariables?: () => string;
  getUIConfig: () => ProviderChatUIConfig;
  getCapabilities: () => ProviderCapabilities;
}
