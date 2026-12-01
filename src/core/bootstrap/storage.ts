import type { VaultFileAdapter } from '../storage/VaultFileAdapter';
import type { Conversation, SessionMetadata } from '../types';

/** Tab manager state persisted across restarts. */
export interface AppTabManagerState {
  openTabs: Array<{ tabId: string; conversationId: string | null; draftModel?: string | null }>;
  activeTabId: string | null;
  expandedTitleTabIds?: string[];
}

/** Provider-neutral session metadata storage options. */
export interface SessionMetadataListOptions {
  /** Receives successful reads incrementally. Batches may follow completion order. */
  onBatch?: (metadata: SessionMetadata[]) => void;
  batchSize?: number;
}

export interface SessionMetadataScanResult {
  metadata: SessionMetadata[];
  /** False when any metadata directory or listed metadata file could not be read. */
  complete: boolean;
  /** Files that were read successfully but did not contain valid session metadata. */
  invalidMetadataCount: number;
}

export interface AppSessionStorage {
  scanMetadata(options?: SessionMetadataListOptions): Promise<SessionMetadataScanResult>;
  listMetadata(options?: SessionMetadataListOptions): Promise<SessionMetadata[]>;
  loadMetadata(id: string): Promise<SessionMetadata | null>;
  saveMetadata(meta: SessionMetadata): Promise<void>;
  deleteMetadata(id: string): Promise<void>;
  toSessionMetadata(conv: Conversation): SessionMetadata;
}

/**
 * Minimal shared app storage contract.
 *
 * This interface covers only the storage concerns that are shared across
 * all providers: Claudian Plus settings, tab manager state, and session metadata.
 *
 * Provider-specific storage surfaces (CC settings, slash commands, skills,
 * agents, MCP config) live behind provider-owned modules.
 */
export interface SharedAppStorage {
  initialize(): Promise<{
    claudianPlus: Record<string, unknown>;
    hasPersistedSettings: boolean;
  }>;
  saveClaudianPlusSettings(settings: Record<string, unknown>): Promise<void>;
  setTabManagerState(state: AppTabManagerState): Promise<void>;
  getTabManagerState(): Promise<AppTabManagerState | null>;
  sessions: AppSessionStorage;
  getAdapter(): VaultFileAdapter;
}
