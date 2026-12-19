import { MEMORY_DIRECTIVE_INSTRUCTION } from './globalMemory';

export interface ResolveSessionAppendicesInput {
  sessionKey: string | null;
  forceFull?: boolean;
  memoryText: string | null;
  responseFormatText?: string | null;
  constitutionText?: string | null;
  userPreferencesText?: string | null;
}

export interface SessionAppendicesResolution {
  memoryAppendix: string | null;
  responseFormatAppendix: string | null;
  constitutionAppendix: string | null;
  userPreferencesAppendix: string | null;
  commit(confirmedSessionKey?: string | null): void;
}

/**
 * Deduplicates session-stable appendices (`MEMORY.md`, generative UI
 * instructions, and vault-native constitution snapshots) within a live provider
 * session so unchanged appendices are sent once per session and mid-session
 * memory edits strip the repeated directive tutorial prefix.
 */
export class SessionAppendixDeduplicator {
  private activeSessionKey: string | null = null;
  private deliveredMemory: string | null | undefined = undefined;
  private deliveredResponseFormat: string | null | undefined = undefined;
  private deliveredConstitution: string | null | undefined = undefined;
  private deliveredUserPreferences: string | null | undefined = undefined;
  private hasDeliveredMemoryDirective = false;

  resolve(input: ResolveSessionAppendicesInput): SessionAppendicesResolution {
    const normalizedResponseFormat = input.responseFormatText ?? null;
    const normalizedConstitution = input.constitutionText ?? null;
    const normalizedUserPreferences = input.userPreferencesText ?? null;
    const isSameLiveSession =
      !input.forceFull
      && Boolean(input.sessionKey)
      && input.sessionKey === this.activeSessionKey;

    let memoryAppendix: string | null;
    let responseFormatAppendix: string | null;
    let constitutionAppendix: string | null;
    let userPreferencesAppendix: string | null;

    if (!isSameLiveSession) {
      memoryAppendix = input.memoryText;
      responseFormatAppendix = normalizedResponseFormat;
      constitutionAppendix = normalizedConstitution;
      userPreferencesAppendix = normalizedUserPreferences;
    } else {
      if (input.memoryText === this.deliveredMemory || input.memoryText === null) {
        memoryAppendix = null;
      } else if (
        this.hasDeliveredMemoryDirective
        && input.memoryText.startsWith(MEMORY_DIRECTIVE_INSTRUCTION)
      ) {
        memoryAppendix = input.memoryText
          .slice(MEMORY_DIRECTIVE_INSTRUCTION.length)
          .trimStart();
      } else {
        memoryAppendix = input.memoryText;
      }

      responseFormatAppendix = normalizedResponseFormat === this.deliveredResponseFormat
        ? null
        : normalizedResponseFormat;

      constitutionAppendix = normalizedConstitution === this.deliveredConstitution
        ? null
        : normalizedConstitution;

      userPreferencesAppendix = normalizedUserPreferences === this.deliveredUserPreferences
        ? null
        : normalizedUserPreferences;
    }

    return {
      memoryAppendix,
      responseFormatAppendix,
      constitutionAppendix,
      userPreferencesAppendix,
      commit: (confirmedSessionKey?: string | null) => {
        const key = confirmedSessionKey ?? input.sessionKey;
        if (!key) {
          return;
        }
        const continuedSameSession =
          !input.forceFull && key === this.activeSessionKey;
        const deliveredDirectiveNow = Boolean(
          input.memoryText?.startsWith(MEMORY_DIRECTIVE_INSTRUCTION),
        );
        this.activeSessionKey = key;
        this.deliveredMemory = input.memoryText;
        this.deliveredResponseFormat = normalizedResponseFormat;
        this.deliveredConstitution = normalizedConstitution;
        this.deliveredUserPreferences = normalizedUserPreferences;
        this.hasDeliveredMemoryDirective =
          (continuedSameSession && this.hasDeliveredMemoryDirective)
          || deliveredDirectiveNow;
      },
    };
  }

  reset(): void {
    this.activeSessionKey = null;
    this.deliveredMemory = undefined;
    this.deliveredResponseFormat = undefined;
    this.deliveredConstitution = undefined;
    this.deliveredUserPreferences = undefined;
    this.hasDeliveredMemoryDirective = false;
  }
}
