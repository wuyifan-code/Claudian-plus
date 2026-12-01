import type { AppTabManagerState } from '../core/bootstrap/storage';
import type { ObsidianMcpServerHandle } from '../core/mcp/ObsidianMcpServer';
import type { GlobalMemoryStore } from '../core/memory';
import type { ProviderHost } from '../core/providers/ProviderHost';
import type { AgentSkillRegistry } from '../core/skills/AgentSkillRegistry';
import type { AgentSkillRepository } from '../core/skills/AgentSkillRepository';
import type { Conversation, ConversationMeta, SessionMetadata } from '../core/types';
import type { ProviderId } from '../core/types/provider';
import type { RuntimeStateStore } from '../core/types/runtimeState';
import type { ComposerEnhancement } from './chat/composer/types';

/**
 * Application and data capabilities consumed by feature controllers and renderers.
 *
 * Intentionally excludes multi-view tab management (`getView`, `getAllViews`,
 * `findConversationAcrossViews`) so leaf controllers and renderers never couple
 * back to `TabData` or view-host orchestration.
 */
export interface FeatureAppHost extends ProviderHost {
  readonly providerHost: ProviderHost;

  /**
   * Synchronous UI state (onboarding flag, per-install device key) that the
   * plugin persists with its settings instead of the renderer storage.
   */
  getRuntimeStateStore(): RuntimeStateStore;

  /** Get the global ~/.claudian-plus/MEMORY.md store. */
  getGlobalMemoryStore?(): GlobalMemoryStore;

  /** Get active chat context including current provider, model, and active file. */
  getActiveChatContext?(): { providerId: ProviderId; model: string | null; activeFilePath?: string } | null;

  /** Expose native Obsidian tools via local SSE MCP server for Claude Code. */
  ensureObsidianMcpServer?(): Promise<ObsidianMcpServerHandle>;

  getActiveEnvironmentVariables(providerId?: ProviderId): string;

  /** Notifies providers that shared vault agent skills changed. */
  notifyAgentSkillsChanged(): Promise<void>;

  /** Optional live-preview composer enhancement for the chat input. */
  getComposerEnhancement?(): ComposerEnhancement | null;

  /** Shared agent-skill repository for vault .agents/skills management. */
  getAgentSkillRepository(): AgentSkillRepository;

  /** Read-only registry that scans shared skill roots and produces snapshots. */
  getAgentSkillRegistry(): AgentSkillRegistry;

  createConversation(options?: {
    providerId?: ProviderId;
    sessionId?: string;
    selectedModel?: string;
  }): Promise<Conversation>;
  switchConversation(id: string): Promise<Conversation | null>;
  deleteConversation(
    id: string,
    options?: { deleteProviderSession?: boolean },
  ): Promise<void>;
  handleMissingProviderSession(
    id: string,
    missingProviderSessionId?: string,
  ): Promise<'deleted' | 'reset' | 'preserved' | 'not_found'>;
  renameConversation(id: string, title: string): Promise<void>;
  updateConversation(id: string, updates: Partial<Conversation>): Promise<void>;
  getConversationById(id: string): Promise<Conversation | null>;
  getCachedConversation(id: string): Conversation | null;
  getConversationSync(id: string): Conversation | null;
  getConversationList(): ConversationMeta[];
  /** Builds missing cold-start transcript indexes for explicit history search. */
  ensureConversationSearchIndex?(ids: string[]): Promise<void>;

  persistTabManagerState(state: AppTabManagerState): Promise<void>;
  /** Loads the latest persisted session metadata (generated-UI state hydration). */
  loadSessionMetadata?(id: string): Promise<SessionMetadata | null>;
  /** Persists session metadata as-is; callers must merge against the latest on disk. */
  saveSessionMetadata?(metadata: SessionMetadata): Promise<void>;
}
