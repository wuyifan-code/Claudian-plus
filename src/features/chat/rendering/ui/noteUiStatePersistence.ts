import type { App } from 'obsidian';

import { isPlainObject } from '../../../../utils/guards';
import {
  isJsonSafeValue,
  UI_STATE_BLOCK_LIMIT_CHARS,
  UI_STATE_FLUSH_DEBOUNCE_MS,
} from './uiStatePersistence';

const STORAGE_KEY = 'claudian-plus:note-ui-state:v1';
// Keep localStorage usage bounded, even for notes that have been deleted or edited.
const MAX_SAVED_BLOCKS = 64;

function readSnapshot(app: App): Record<string, unknown> {
  const saved: unknown = app.loadLocalStorage(STORAGE_KEY);
  return isPlainObject(saved) ? saved : {};
}

function jsonSafeEntries(entries: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(entries).filter(([, value]) => isJsonSafeValue(value)));
}

export function loadNoteUiState(app: App, key: string): Record<string, unknown> {
  try {
    const entries = readSnapshot(app)[key];
    return isPlainObject(entries) ? jsonSafeEntries(entries) : {};
  } catch {
    // Local storage can be unavailable. The note still works with its defaults.
    return {};
  }
}

export function saveNoteUiStates(
  app: App,
  updates: Iterable<readonly [string, Record<string, unknown>]>,
): void {
  try {
    const pending: Array<readonly [string, Record<string, unknown>]> = [];
    for (const [key, entries] of updates) {
      const safe = jsonSafeEntries(entries);
      if (JSON.stringify(safe).length > UI_STATE_BLOCK_LIMIT_CHARS) continue;
      pending.push([key, safe]);
    }
    if (pending.length === 0) return;

    const saved = readSnapshot(app);
    // App local storage is synchronous. Merge with the latest snapshot so a
    // change in one widget preserves the other notes' and widgets' state.
    for (const [key, safe] of pending) {
      delete saved[key];
      if (Object.keys(safe).length > 0) saved[key] = safe;
    }
    const recent = Object.entries(saved).slice(-MAX_SAVED_BLOCKS);
    app.saveLocalStorage(STORAGE_KEY, recent.length > 0 ? Object.fromEntries(recent) : null);
  } catch {
    // State stays usable in the mounted widget if the device cannot save it.
  }
}

export function saveNoteUiState(app: App, key: string, entries: Record<string, unknown>): void {
  saveNoteUiStates(app, [[key, entries]]);
}

/** Coalesces rapid note widget state edits into bounded localStorage writes. */
export class NoteUiStatePersistence {
  private readonly dirtyKeys = new Set<string>();
  private flushTimer: number | null = null;
  private disposed = false;

  constructor(
    private readonly app: App,
    private readonly readEntries: (key: string) => Record<string, unknown>,
    private readonly debounceMs: number = UI_STATE_FLUSH_DEBOUNCE_MS,
  ) {}

  schedule(key: string): void {
    if (this.disposed) return;
    this.dirtyKeys.add(key);
    if (this.flushTimer !== null) return;
    this.flushTimer = window.setTimeout(() => {
      this.flushTimer = null;
      this.flushAll();
    }, this.debounceMs);
  }

  flushKey(key: string): void {
    if (this.disposed || !this.dirtyKeys.delete(key)) return;
    if (this.dirtyKeys.size === 0) this.cancelTimer();
    saveNoteUiStates(this.app, [[key, this.readEntries(key)]]);
  }

  flushAll(): void {
    this.cancelTimer();
    if (this.dirtyKeys.size === 0) return;
    const updates: Array<readonly [string, Record<string, unknown>]> = [];
    for (const key of this.dirtyKeys) {
      updates.push([key, this.readEntries(key)]);
    }
    this.dirtyKeys.clear();
    saveNoteUiStates(this.app, updates);
  }

  dispose(): void {
    if (this.disposed) return;
    this.flushAll();
    this.disposed = true;
  }

  private cancelTimer(): void {
    if (this.flushTimer !== null) {
      window.clearTimeout(this.flushTimer);
      this.flushTimer = null;
    }
  }
}
