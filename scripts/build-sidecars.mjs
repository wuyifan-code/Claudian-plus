#!/usr/bin/env node
/**
 * Compiles typed sidecar entry points into standalone bundles embedded in
 * `src/core/obsidian/sidecar/generatedBundles.json` so `portableToolRuntime.ts`
 * emits typechecked, linted Node scripts rather than inline string literals.
 */

import esbuild from 'esbuild';
import { builtinModules } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const SIDECAR_DIR = join(ROOT, 'src', 'core', 'obsidian', 'sidecar');

const nodeExternals = [
  ...builtinModules,
  ...builtinModules.map((mod) => `node:${mod}`),
];

async function bundleSidecar(entryFile, format, extraExternal = [], banner = undefined) {
  const result = await esbuild.build({
    entryPoints: [join(SIDECAR_DIR, entryFile)],
    bundle: true,
    write: false,
    platform: 'node',
    target: 'node20',
    format,
    minify: false,
    charset: 'utf8',
    external: [...nodeExternals, ...extraExternal],
    ...(banner ? { banner: { js: banner } } : {}),
  });
  return result.outputFiles[0].text;
}

const [stdioMcp, httpMcp, piExtension] = await Promise.all([
  bundleSidecar('stdioMcpEntry.ts', 'cjs', [], '#!/usr/bin/env node'),
  bundleSidecar('httpMcpEntry.ts', 'cjs', [], '#!/usr/bin/env node'),
  bundleSidecar('piExtensionEntry.ts', 'esm', ['typebox', '@sinclair/typebox']),
]);

const outPath = join(SIDECAR_DIR, 'generatedBundles.json');
writeFileSync(
  outPath,
  `${JSON.stringify({ stdioMcp, httpMcp, piExtension }, null, 2)}\n`,
  'utf8',
);
console.log(`Built portable sidecars -> ${outPath}`);
