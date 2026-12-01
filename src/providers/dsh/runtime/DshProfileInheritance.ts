/**
 * Provider and model routing inherited from the Desktop profile.
 *
 * The plugin boots its own `web` profile, which is independent from the profile
 * the Desktop application composes. Copying only the model-routing patch
 * entries keeps the model menu identical to the Desktop app without mounting
 * that application's plugin tree a second time.
 */

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** Entries that are not provider adapters but decide which route a turn uses. */
const ROUTING_IDS = new Set(['agent-default-model', 'subagent-model-selection-settings']);
const ID_PATTERN = /^-\s+id:\s*['"]?([A-Za-z0-9._/-]+)['"]?/u;

export function inheritsDesktopProviderEntry(id: string): boolean {
  return id.startsWith('llm-') || ROUTING_IDS.has(id);
}

/**
 * Keep the top-level patch entries that select providers and models.
 *
 * Works on the original text instead of a parsed document so `!!js` values and
 * comments survive verbatim; only top-level `- ` lines open an entry, so nested
 * lists (an `insert:` payload) stay inside the entry that owns them.
 */
export function selectDesktopProviderOverlay(text: string): string {
  const entries: string[][] = [];
  let current: string[] | undefined;
  for (const line of text.split(/\r?\n/u)) {
    if (/^-\s/u.test(line)) {
      current = [line];
      entries.push(current);
      continue;
    }
    current?.push(line);
  }
  const selected = entries.filter(entry => {
    const id = entry[0].match(ID_PATTERN)?.[1];
    return id !== undefined && inheritsDesktopProviderEntry(id);
  });
  if (!selected.length) return '';
  return `${selected.map(entry => entry.join('\n').replace(/\s+$/u, '')).join('\n')}\n`;
}

/** Read the Desktop profile's own patch layer; null when that profile was never composed. */
export async function readDesktopProviderOverlay(home: string): Promise<string | null> {
  const path = join(home, 'profiles', 'desktop', 'cordis.patch.yml');
  try {
    const overlay = selectDesktopProviderOverlay(await readFile(path, 'utf8'));
    return overlay || null;
  } catch {
    return null;
  }
}
