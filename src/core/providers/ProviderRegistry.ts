import type { AuxQueryRunner } from '../auxiliary/AuxQueryRunner';
import type { ChatRuntime } from '../runtime/ChatRuntime';
import { decodeProviderModelSelectionId } from './modelSelection';
import type { ProviderHost } from './ProviderHost';
import {
  type CreateChatRuntimeOptions,
  DEFAULT_CHAT_PROVIDER_ID,
  type InstructionRefineService,
  type ProviderCapabilities,
  type ProviderChatUIConfig,
  type ProviderConversationHistoryService,
  type ProviderId,
  type ProviderRegistration,
  type ProviderSettingsReconciler,
  type ProviderSettingsStorageAdapter,
  type ProviderSubagentLifecycleAdapter,
  type ProviderTaskResultInterpreter,
  type ProviderUIOption,
  type TitleGenerationCallback,
  type TitleGenerationService,
} from './types';

/**
 * Registry for chat-facing provider services.
 *
 * Bootstrap concerns (default settings, shared storage, CLI resolution,
 * workspace command/agent services) are composed explicitly in `main.ts`
 * through `src/core/bootstrap/` and `src/providers/<id>/app/`.
 */
export class ProviderRegistry {
  private static registrations: Partial<Record<ProviderId, ProviderRegistration>> = {};

  static register(
    providerId: ProviderId,
    registration: ProviderRegistration,
  ): void {
    this.registrations[providerId] = registration;
  }

  private static getProviderRegistration(providerId: ProviderId): ProviderRegistration {
    const registration = this.registrations[providerId];
    if (!registration) {
      throw new Error(`Provider "${providerId}" is not registered.`);
    }
    return registration;
  }

  static createChatRuntime(options: CreateChatRuntimeOptions): ChatRuntime {
    const providerId = options.providerId ?? DEFAULT_CHAT_PROVIDER_ID;
    return this.getProviderRegistration(providerId).createRuntime(options);
  }

  static createTitleGenerationService(plugin: ProviderHost, providerId?: ProviderId): TitleGenerationService {
    if (!providerId) {
      return new RoutedTitleGenerationService(plugin);
    }
    return this.getProviderRegistration(providerId).createTitleGenerationService(plugin);
  }

  static resolveTitleGenerationProviderId(settings: Record<string, unknown>): ProviderId {
    const titleModel = typeof settings.titleGenerationModel === 'string'
      ? settings.titleGenerationModel.trim()
      : '';

    if (!titleModel) {
      return DEFAULT_CHAT_PROVIDER_ID;
    }

    return this.resolveProviderForModel(titleModel, settings, {
      fallbackProviderId: DEFAULT_CHAT_PROVIDER_ID,
      onlyEnabledProviders: true,
    });
  }

  static createInstructionRefineService(plugin: ProviderHost, providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID): InstructionRefineService {
    return this.getProviderRegistration(providerId).createInstructionRefineService(plugin);
  }

  static getConversationHistoryService(
    providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID,
  ): ProviderConversationHistoryService {
    return this.getProviderRegistration(providerId).historyService;
  }

  static getTaskResultInterpreter(
    providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID,
  ): ProviderTaskResultInterpreter {
    return this.getProviderRegistration(providerId).taskResultInterpreter;
  }

  static getSubagentLifecycleAdapter(
    providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID,
  ): ProviderSubagentLifecycleAdapter | null {
    return this.getProviderRegistration(providerId).subagentLifecycleAdapter ?? null;
  }

  static getCapabilities(providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID): ProviderCapabilities {
    return this.getProviderRegistration(providerId).capabilities;
  }

  static getEnvironmentKeyPatterns(providerId: ProviderId): RegExp[] {
    return this.getProviderRegistration(providerId).environmentKeyPatterns ?? [];
  }

  static getChatUIConfig(providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID): ProviderChatUIConfig {
    return this.getProviderRegistration(providerId).chatUIConfig;
  }

  static createAuxQueryRunner(
    plugin: ProviderHost,
    providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID,
  ): AuxQueryRunner {
    const registration = this.getProviderRegistration(providerId);
    if (!registration.createAuxQueryRunner) {
      throw new Error(`Provider "${providerId}" does not support auxiliary queries.`);
    }
    return registration.createAuxQueryRunner(plugin);
  }

  /**
   * Resolves an enabled provider capable of running auxiliary queries, preferring
   * `preferredProviderId`, then the default chat provider, then any enabled aux provider.
   */
  static resolveAuxQueryProviderId(
    settings: Record<string, unknown>,
    preferredProviderId?: ProviderId | null,
  ): ProviderId | null {
    const canServe = (candidate: ProviderId): boolean => {
      const registration = this.registrations[candidate];
      if (!registration) {
        return false;
      }
      return Boolean(registration.createAuxQueryRunner) && this.isEnabled(candidate, settings);
    };

    if (preferredProviderId && canServe(preferredProviderId)) {
      return preferredProviderId;
    }
    if (canServe(DEFAULT_CHAT_PROVIDER_ID)) {
      return DEFAULT_CHAT_PROVIDER_ID;
    }
    for (const providerId of this.getRegisteredProviderIds()) {
      if (canServe(providerId)) {
        return providerId;
      }
    }
    return null;
  }

  static getTitleGenerationModelOptions(
    settings: Record<string, unknown>,
  ): ProviderUIOption[] {
    const options: ProviderUIOption[] = [];
    const seenValues = new Set<string>();

    for (const providerId of this.getRegisteredProviderIds()) {
      if (!this.isEnabled(providerId, settings)) {
        continue;
      }

      for (const option of this.getChatUIConfig(providerId).getModelOptions(settings)) {
        if (seenValues.has(option.value)) {
          continue;
        }
        seenValues.add(option.value);
        options.push(option);
      }
    }

    return options;
  }

  static getSettingsReconciler(providerId: ProviderId = DEFAULT_CHAT_PROVIDER_ID): ProviderSettingsReconciler {
    return this.getProviderRegistration(providerId).settingsReconciler;
  }

  static getSettingsStorageAdapter(providerId: ProviderId): ProviderSettingsStorageAdapter {
    const registration = this.getProviderRegistration(providerId);
    if (!('settingsStorage' in registration)) {
      throw new Error(`Provider "${providerId}" does not own settings storage normalization.`);
    }
    return registration.settingsStorage as ProviderSettingsStorageAdapter;
  }

  static getRegisteredProviderIds(): ProviderId[] {
    return Object.keys(this.registrations);
  }

  static getEnabledProviderIds(settings: Record<string, unknown>): ProviderId[] {
    return this.getRegisteredProviderIds()
      .filter(providerId => this.getProviderRegistration(providerId).isEnabled(settings))
      .sort((a, b) => (
        this.getProviderRegistration(a).blankTabOrder - this.getProviderRegistration(b).blankTabOrder
      ));
  }

  static getProviderDisplayName(providerId: ProviderId): string {
    return this.getProviderRegistration(providerId).displayName;
  }

  static isEnabled(providerId: ProviderId, settings: Record<string, unknown>): boolean {
    return this.getProviderRegistration(providerId).isEnabled(settings);
  }

  static setEnabled(
    providerId: ProviderId,
    settings: Record<string, unknown>,
    enabled: boolean,
  ): void {
    const registration = this.getProviderRegistration(providerId);
    if (registration.setEnabled) {
      registration.setEnabled(settings, enabled);
      return;
    }

    if (registration.isEnabled(settings) !== enabled) {
      throw new Error(`Provider "${providerId}" enablement is not configurable.`);
    }
  }

  private static isRegisteredAndEnabled(
    providerId: ProviderId,
    settings: Record<string, unknown>,
  ): boolean {
    return this.getRegisteredProviderIds().includes(providerId) && this.isEnabled(providerId, settings);
  }

  static resolveSettingsProviderId(settings: Record<string, unknown>): ProviderId {
    const current = typeof settings.settingsProvider === 'string'
      ? settings.settingsProvider.trim()
      : '';
    if (current && this.isRegisteredAndEnabled(current, settings)) {
      return current;
    }

    if (this.isRegisteredAndEnabled(DEFAULT_CHAT_PROVIDER_ID, settings)) {
      return DEFAULT_CHAT_PROVIDER_ID;
    }

    return this.getEnabledProviderIds(settings)[0] ?? DEFAULT_CHAT_PROVIDER_ID;
  }

  static resolveDefaultChatProviderId(settings: Record<string, unknown>): ProviderId | null {
    const configured = typeof settings.defaultChatProviderId === 'string'
      ? settings.defaultChatProviderId.trim()
      : '';
    if (!configured) {
      return null;
    }

    if (this.isRegisteredAndEnabled(configured, settings)) {
      return configured;
    }

    if (this.isRegisteredAndEnabled(DEFAULT_CHAT_PROVIDER_ID, settings)) {
      return DEFAULT_CHAT_PROVIDER_ID;
    }

    return this.getEnabledProviderIds(settings)[0] ?? DEFAULT_CHAT_PROVIDER_ID;
  }

  /**
   * Resolves the provider for a newly created conversation when no explicit
   * providerId was supplied: configured enabled default chat provider first,
   * otherwise the active enabled settings provider.
   */
  static resolveNewConversationProviderId(settings: Record<string, unknown>): ProviderId {
    const configured = typeof settings.defaultChatProviderId === 'string'
      ? settings.defaultChatProviderId.trim()
      : '';
    if (configured && this.isRegisteredAndEnabled(configured, settings)) {
      return configured;
    }

    return this.resolveSettingsProviderId(settings);
  }

  static resolveProviderForModel(
    model: string,
    settings: Record<string, unknown> = {},
    options: {
      onlyEnabledProviders?: boolean;
      fallbackProviderId?: ProviderId;
    } = {},
  ): ProviderId {
    const providerIds = options.onlyEnabledProviders
      ? this.getEnabledProviderIds(settings)
      : this.getRegisteredProviderIds();
    const fallbackProviderId = (
      options.fallbackProviderId
      && (!options.onlyEnabledProviders || this.isEnabled(options.fallbackProviderId, settings))
    )
      ? options.fallbackProviderId
      : (options.onlyEnabledProviders
        ? this.resolveSettingsProviderId(settings)
        : DEFAULT_CHAT_PROVIDER_ID);
    const decodedSelection = decodeProviderModelSelectionId(model);

    if (
      decodedSelection
      && providerIds.includes(decodedSelection.providerId)
      && (!options.onlyEnabledProviders || this.isEnabled(decodedSelection.providerId, settings))
    ) {
      return decodedSelection.providerId;
    }

    for (const providerId of providerIds) {
      if (providerId === fallbackProviderId) {
        continue;
      }

      if (this.getChatUIConfig(providerId).ownsModel(model, settings)) {
        return providerId;
      }
    }

    return fallbackProviderId;
  }

  static getCustomModelIds(envVars: Record<string, string>): Set<string> {
    const ids = new Set<string>();
    for (const providerId of this.getRegisteredProviderIds()) {
      for (const modelId of this.getChatUIConfig(providerId).getCustomModelIds(envVars)) {
        ids.add(modelId);
      }
    }
    return ids;
  }
}

interface ActiveTitleGeneration {
  service: TitleGenerationService;
}

class RoutedTitleGenerationService implements TitleGenerationService {
  private readonly activeGenerations = new Map<string, ActiveTitleGeneration>();

  constructor(private readonly plugin: ProviderHost) {}

  async generateTitle(
    conversationId: string,
    userMessage: string,
    callback: TitleGenerationCallback,
  ): Promise<void> {
    await this.routeTitleGeneration(conversationId, userMessage, callback, false);
  }

  async generateTitleManually(
    conversationId: string,
    userMessage: string,
    callback: TitleGenerationCallback,
  ): Promise<void> {
    await this.routeTitleGeneration(conversationId, userMessage, callback, true);
  }

  private async routeTitleGeneration(
    conversationId: string,
    userMessage: string,
    callback: TitleGenerationCallback,
    manual: boolean,
  ): Promise<void> {
    const providerId = ProviderRegistry.resolveTitleGenerationProviderId(
      this.plugin.settings,
    );
    const service = ProviderRegistry.createTitleGenerationService(this.plugin, providerId);
    const generation = { service };
    const previous = this.activeGenerations.get(conversationId);

    this.activeGenerations.set(conversationId, generation);
    previous?.service.cancel();

    const handler: TitleGenerationCallback = async (convId, result) => {
      if (this.activeGenerations.get(conversationId) !== generation) {
        return;
      }
      await callback(convId, result);
    };

    try {
      if (manual && service.generateTitleManually) {
        await service.generateTitleManually(conversationId, userMessage, handler);
      } else {
        await service.generateTitle(conversationId, userMessage, handler);
      }
    } finally {
      if (this.activeGenerations.get(conversationId) === generation) {
        this.activeGenerations.delete(conversationId);
      }
    }
  }

  cancel(): void {
    const services = new Set<TitleGenerationService>(
      [...this.activeGenerations.values()].map(generation => generation.service),
    );
    this.activeGenerations.clear();
    for (const service of services) {
      service.cancel();
    }
  }
}
