import type { App } from 'obsidian';

import { isPlainObject } from '../../../../utils/guards';
import { isJsonSafeValue, UI_STATE_BLOCK_LIMIT_CHARS } from './uiStatePersistence';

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

export function saveNoteUiState(app: App, key: string, entries: Record<string, unknown>): void {
  try {
    const safe = jsonSafeEntries(entries);
    if (JSON.stringify(safe).length > UI_STATE_BLOCK_LIMIT_CHARS) return;

    const saved = readSnapshot(app);
    // App local storage is synchronous. Merge with the latest snapshot so a
    // change in one widget preserves the other notes' and widgets' state.
    delete saved[key];
    if (Object.keys(safe).length > 0) saved[key] = safe;
    const recent = Object.entries(saved).slice(-MAX_SAVED_BLOCKS);
    app.saveLocalStorage(STORAGE_KEY, recent.length > 0 ? Object.fromEntries(recent) : null);
  } catch {
    // State stays usable in the mounted widget if the device cannot save it.
  }
}
