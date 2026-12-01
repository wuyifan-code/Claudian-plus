import type { App, Plugin } from 'obsidian';

import type { ProviderId } from '../../../core/providers/types';
import type { FeatureHost } from '../../FeatureHost';
import type { SettingsSearchEntry } from '../settingsSearch';

/** Narrow host contract passed from `ClaudianPlusSettingTab` to category renderers. */
export interface SettingsSectionContext {
  readonly app: App;
  readonly plugin: FeatureHost & Plugin;
  createCard(container: HTMLElement, title?: string): HTMLElement;
  registerSearchEntry(entry: SettingsSearchEntry): void;
  scheduleDebouncedSave(key: string, fn: () => void | Promise<void>, delayMs?: number): void;
  flushPendingDebouncedSaves(key?: string): void;
  rerenderCurrentCategory(): void;
  refreshTabDisplay(): void;
  selectCategory(categoryId: string): void;
  setRefreshTitleModelOptions(fn: (() => void) | null): void;
  restartServiceForPromptChange(): Promise<void>;
  renderCustomContextLimits(container: HTMLElement, providerId?: ProviderId): void;
  notify(message: string): void;
}
