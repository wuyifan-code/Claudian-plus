import { createStandardCliResolverClass } from '../../../core/providers/CachedCliResolver';
import { getAntigravityProviderSettings } from '../settings';
import { ANTIGRAVITY_BINARY_NAME, ANTIGRAVITY_PROVIDER_ID } from './AntigravityLaunchSpec';

export const AntigravityCliResolver = createStandardCliResolverClass({
  providerId: ANTIGRAVITY_PROVIDER_ID,
  binaryName: ANTIGRAVITY_BINARY_NAME,
  getProviderSettings: getAntigravityProviderSettings,
});
