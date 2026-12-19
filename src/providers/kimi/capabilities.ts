import type { ProviderCapabilities } from '../../core/providers/types';

export const KIMI_PROVIDER_CAPABILITIES: Readonly<ProviderCapabilities> = Object.freeze({
  providerId: 'kimi',
  supportsPersistentRuntime: true,
  supportsNativeHistory: true,
  supportsPlanMode: false,
  supportsRewind: false,
  supportsFork: false,
  supportsProviderCommands: true,
  supportsImageAttachments: true,
  supportsInstructionMode: true,
  supportsMcpTools: true,
  supportsSharedAgentSkills: false,
  supportsTurnSteer: false,
  reasoningControl: 'none',
  constitutionDelivery: 'first-turn',
});
