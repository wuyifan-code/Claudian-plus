export type ProviderId = string;

export type ConstitutionDelivery = 'system-prompt' | 'first-turn' | 'persona-config';

export interface ProviderCapabilities {
  providerId: ProviderId;
  supportsPersistentRuntime: boolean;
  supportsNativeHistory: boolean;
  supportsPlanMode: boolean;
  supportsRewind: boolean;
  supportsFork: boolean;
  supportsProviderCommands: boolean;
  supportsImageAttachments: boolean;
  supportsInstructionMode: boolean;
  supportsMcpTools: boolean;
  supportsSharedAgentSkills?: boolean;
  supportsTurnSteer?: boolean;
  reasoningControl: 'effort' | 'token-budget' | 'none';
  planPathPrefix?: string;
  constitutionDelivery?: ConstitutionDelivery;
}

export interface ProviderCliResolutionContext {
  executionTarget?: unknown;
}
