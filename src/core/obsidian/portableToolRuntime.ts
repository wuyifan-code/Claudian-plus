/**
 * Portable Obsidian tool runtime used by providers that cannot host an
 * in-process Obsidian API (OpenCode ACP, Kimi ACP, and Pi RPC).
 *
 * The runtime sidecar scripts are authored as typed, linted TypeScript modules
 * under `src/core/obsidian/sidecar/` and compiled by `scripts/build-sidecars.mjs`
 * into `generatedBundles.json`.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';

import generatedBundles from './sidecar/generatedBundles.json';
import { PORTABLE_OBSIDIAN_TOOL_NAMES } from './sidecar/toolDefinitions';

export { PORTABLE_OBSIDIAN_TOOL_NAMES };

export function buildPortableObsidianMcpScript(): string {
  return generatedBundles.stdioMcp;
}

export function buildPortableObsidianHttpMcpScript(): string {
  return generatedBundles.httpMcp;
}

export function buildPortablePiExtensionScript(): string {
  return generatedBundles.piExtension;
}

const materializedPiExtensionSources = new Map<string, string>();

/** Materialize the Pi extension before the subprocess is spawned. */
export function ensurePortablePiExtension(extensionPath: string): string {
  const source = buildPortablePiExtensionScript();
  if (materializedPiExtensionSources.get(extensionPath) === source) {
    return extensionPath;
  }
  fs.mkdirSync(path.dirname(extensionPath), { recursive: true });
  try {
    if (fs.readFileSync(extensionPath, 'utf8') === source) {
      materializedPiExtensionSources.set(extensionPath, source);
      return extensionPath;
    }
  } catch {
    // Missing or unreadable file; rewrite it below.
  }
  fs.writeFileSync(extensionPath, source, 'utf8');
  materializedPiExtensionSources.set(extensionPath, source);
  return extensionPath;
}

/** Async variant of ensurePortablePiExtension to avoid main-thread fs.*Sync calls. */
export async function ensurePortablePiExtensionAsync(extensionPath: string): Promise<string> {
  const source = buildPortablePiExtensionScript();
  if (materializedPiExtensionSources.get(extensionPath) === source) {
    return extensionPath;
  }
  await fs.promises.mkdir(path.dirname(extensionPath), { recursive: true });
  try {
    if (await fs.promises.readFile(extensionPath, 'utf8') === source) {
      materializedPiExtensionSources.set(extensionPath, source);
      return extensionPath;
    }
  } catch {
    // Missing or unreadable file; rewrite it below.
  }
  await fs.promises.writeFile(extensionPath, source, 'utf8');
  materializedPiExtensionSources.set(extensionPath, source);
  return extensionPath;
}
