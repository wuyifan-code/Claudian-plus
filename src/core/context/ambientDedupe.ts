import { type AmbientFormatBudgetOptions, formatAmbientContextXml } from './ambientFormatter';
import type { AmbientContextSnapshot } from './types';

export interface ResolveAmbientDedupeInput {
  conversationId: string | null;
  historyLength: number;
  snapshot: AmbientContextSnapshot | null | undefined;
  budgets?: AmbientFormatBudgetOptions;
}

export interface AmbientDedupeResolution {
  unchanged: boolean;
  commit(confirmedConversationId?: string | null): void;
}

/**
 * Tracks the last ambient-context XML delivered in the active conversation so
 * subsequent turns with an identical active document/focus emit a compact
 * `unchanged="true"` anchor instead of re-serializing up to 32k chars.
 */
export class AmbientContextDeduplicator {
  private activeConversationId: string | null = null;
  private lastDeliveredXml: string | null = null;
  private committedHistoryLength = 0;

  resolve(input: ResolveAmbientDedupeInput): AmbientDedupeResolution {
    const fullXml = formatAmbientContextXml(input.snapshot, {
      ...input.budgets,
      unchanged: false,
    });
    if (!fullXml) {
      return {
        unchanged: false,
        commit: () => {},
      };
    }

    const isSameConversation =
      Boolean(input.conversationId)
      && input.conversationId === this.activeConversationId;
    const historyContinued =
      input.historyLength > 0
      && input.historyLength >= this.committedHistoryLength;
    const unchanged =
      isSameConversation
      && historyContinued
      && this.lastDeliveredXml === fullXml;

    return {
      unchanged,
      commit: (confirmedConversationId?: string | null) => {
        const finalId = confirmedConversationId ?? input.conversationId;
        if (!finalId) {
          return;
        }
        this.activeConversationId = finalId;
        this.lastDeliveredXml = fullXml;
        this.committedHistoryLength = input.historyLength + 1;
      },
    };
  }

  reset(): void {
    this.activeConversationId = null;
    this.lastDeliveredXml = null;
    this.committedHistoryLength = 0;
  }
}
