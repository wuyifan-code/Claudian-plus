import type { ProviderHost } from '@/core/providers/ProviderHost';
import { antigravityProviderCapabilities } from '@/providers/antigravity/capabilities';
import { antigravityProviderRegistration } from '@/providers/antigravity/registration';

function createPlugin(): ProviderHost {
  return {
    app: { vault: { adapter: { basePath: '/tmp/antigravity-vault' } } },
    settings: { providerConfigs: { antigravity: { enabled: false } } },
  } as unknown as ProviderHost;
}

describe('Antigravity provider capabilities', () => {
  it('exposes verified print-mode capabilities including effort control', () => {
    // Verified against agy 1.5.10 (`--effort` + ACP `thought_level` + `agy models`).
    // Unverified multi-turn / MCP / native-history flags remain false.
    expect(antigravityProviderCapabilities).toEqual({
      providerId: 'antigravity',
      supportsPersistentRuntime: false,
      supportsNativeHistory: false,
      supportsPlanMode: false,
      supportsRewind: false,
      supportsFork: false,
      supportsProviderCommands: false,
      supportsImageAttachments: false,
      supportsInstructionMode: false,
      supportsMcpTools: false,
      supportsSharedAgentSkills: false,
      supportsTurnSteer: false,
      reasoningControl: 'effort',
      constitutionDelivery: 'first-turn',
    });
  });

  it('is frozen and shared with the registration and the runtime', () => {
    expect(Object.isFrozen(antigravityProviderCapabilities)).toBe(true);
    expect(antigravityProviderRegistration.capabilities).toBe(antigravityProviderCapabilities);

    const runtime = antigravityProviderRegistration.createRuntime({ plugin: createPlugin() });
    expect(runtime.getCapabilities()).toBe(antigravityProviderCapabilities);
    runtime.cleanup();
  });
});
