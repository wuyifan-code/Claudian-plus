import type { ChatRuntime } from '../core/runtime/ChatRuntime';
import type { ProviderId } from '../core/types/provider';
import type { TabData, TabId, TabManagerViewHost } from './chat/tabs/types';
import type { FeatureAppHost } from './FeatureAppHost';

export type { FeatureAppHost } from './FeatureAppHost';

export interface FeatureTabManagerHost {
  getAllTabs(): TabData[];
  getOrderedTabs(): TabData[];
  moveTab(tabId: TabId, toIndex: number): void;
  getTab(tabId: TabId): TabData | null;
  switchToTab(tabId: TabId): Promise<void>;
  broadcastToAllTabs(action: (runtime: ChatRuntime) => Promise<void>): Promise<void>;
  recycleProviderRuntimes(providerIds: ProviderId | ProviderId[]): Promise<void>;
  scrollToTurnInTab?(tab: TabData, target: { searchQuery?: string; targetTurnId?: string }): boolean;
}

export interface FeatureViewHost extends TabManagerViewHost {
  getActiveTab(): TabData | null;
  getTabManager(): FeatureTabManagerHost | null;
  refreshModelSelector(): void;
  refreshTabControls(): void;
  /** Re-applies the transcript inset after the padding settings change. */
  applyConversationPadding(): void;
  updateHiddenProviderCommands(): void;
  /** Re-applies the plugin-owned chat type size after the setting changes. */
  refreshChatFontSize?(): void;
  refreshOutlineSide?(): void;
  refreshDualColumnLayout?(): void;
  /** Re-renders the empty-tab welcome animation after the mode setting changes. */
  refreshWelcomeAnimation?(): void;
  refreshPermissionToggle?(): void;
}

/** Application and view-orchestration capabilities consumed by top-level features. */
export interface FeatureHost extends FeatureAppHost {
  getView(): FeatureViewHost | null;
  getAllViews(): FeatureViewHost[];
  findConversationAcrossViews(
    conversationId: string,
  ): { view: FeatureViewHost; tabId: TabId } | null;
}
