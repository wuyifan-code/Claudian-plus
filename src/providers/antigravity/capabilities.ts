import type { ProviderCapabilities } from '../../core/providers/types';
import { ANTIGRAVITY_PROVIDER_CAPABILITIES } from './types';

/**
 * Capabilities the shipped Antigravity provider module registers.
 *
 * The constant itself lives in `types.ts` so the runtime, the settings UI, and
 * the registration all read one frozen object instead of three copies that can
 * drift. Verified against `agy` 1.5.10: per-turn print mode (`-p`), CLI model
 * catalog (`agy models` / `agy acp`), and per-model reasoning effort control
 * (`--effort` / ACP `thought_level`) are enabled while persistent runtime,
 * native history, plan mode, rewind, fork, provider commands, images,
 * instruction mode, MCP, shared skills, and turn steering stay disabled until
 * verified end-to-end.
 */
export const antigravityProviderCapabilities: Readonly<ProviderCapabilities> =
  ANTIGRAVITY_PROVIDER_CAPABILITIES;
