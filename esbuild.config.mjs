import esbuild from 'esbuild';
import { builtinModules } from 'node:module';
import path from 'path';
import process from 'process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  promises as fsPromises,
  readFileSync,
} from 'fs';
import rendererSafeUnrefHelpers from './scripts/rendererSafeUnref.js';
import { bundleNodeWebSocket } from './scripts/nodeWebSocket.mjs';

const {
  findUnsafeTimerUnrefSites,
  patchRendererUnsafeUnrefSites,
} = rendererSafeUnrefHelpers;

// Load .env.local if it exists
if (existsSync('.env.local')) {
  const envContent = readFileSync('.env.local', 'utf-8');
  for (const rawLine of envContent.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;

    const match = line.match(/^([^=]+)=(.*)$/);
    if (!match) continue;

    const key = match[1].trim();
    let value = match[2].trim();
    if ((value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }

    if (key && !process.env[key]) {
      process.env[key] = value;
    }
  }
}

const prod = process.argv[2] === 'production';
const pluginManifest = JSON.parse(readFileSync('manifest.json', 'utf8'));

// The distributed plugin ships only main.js, manifest.json, and styles.css, so a
// LICENSE file next to the bundle is never downloaded by Obsidian. The MIT notice
// therefore has to travel inside main.js. LICENSE stays the single source of truth.
const licenseText = readFileSync('LICENSE', 'utf8').trim().replace(/\*\//g, '* /');
const licenseBanner = [
  '/*',
  ' * Claudian Plus — https://github.com/wuyifan-code/Claudian-plus',
  ' *',
  ' * This bundle contains code derived from Claudian',
  ' * (https://github.com/YishenTu/claudian). The upstream copyright notice and the',
  ' * full MIT permission notice are reproduced below, as the license requires.',
  ' *',
  ...licenseText.split(/\r?\n/).map((line) => (line.trim().length > 0 ? ` * ${line}` : ' *')),
  ' */',
].join('\n');

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function getNamedImportAliases(contents, exportName, moduleNames) {
  const aliases = new Set([exportName]);
  const importPattern = /import\s*\{([^}]+)\}\s*from\s*["']([^"']+)["']/g;
  let match;

  while ((match = importPattern.exec(contents)) !== null) {
    const [, specifiers, moduleName] = match;
    if (!moduleNames.includes(moduleName)) continue;

    for (const specifier of specifiers.split(',')) {
      const parts = specifier.trim().split(/\s+as\s+/);
      if (parts[0] === exportName) {
        aliases.add(parts[1] ?? exportName);
      }
    }
  }

  return [...aliases];
}

function patchSdkImportMetaUrl(contents) {
  let patched = contents.replace(
    'createRequire(import.meta.url)',
    'createRequire(__filename)',
  );

  for (const alias of getNamedImportAliases(patched, 'createRequire', ['module', 'node:module'])) {
    patched = patched.replace(
      new RegExp(`\\b${escapeRegExp(alias)}\\(import\\.meta\\.url\\)`, 'g'),
      `${alias}(__filename)`,
    );
  }

  for (const alias of getNamedImportAliases(patched, 'fileURLToPath', ['url', 'node:url'])) {
    patched = patched.replace(
      new RegExp(`\\b${escapeRegExp(alias)}\\(import\\.meta\\.url\\)`, 'g'),
      '__filename',
    );
  }

  return patched;
}

const patchSdkImportMeta = {
  name: 'patch-sdk-import-meta',
  setup(build) {
    build.onLoad(
      {
        filter: /[\\/]node_modules[\\/]@anthropic-ai[\\/]claude-agent-sdk[\\/]sdk\.mjs$/,
      },
      async (args) => {
        const contents = await fsPromises.readFile(args.path, 'utf8');
        return {
          contents: patchSdkImportMetaUrl(contents),
          loader: 'js',
        };
      },
    );
  },
};

function createPatchRendererUnsafeUnref(outputPaths) {
  return {
    name: 'patch-renderer-unsafe-unref',
    setup(build) {
      build.onEnd(async (result) => {
        if (result.errors.length > 0) return;

        for (const outputPath of outputPaths) {
          if (!existsSync(outputPath)) continue;
          const bundlePath = path.join(process.cwd(), outputPath);
          const originalContents = await fsPromises.readFile(bundlePath, 'utf8');
          if (!originalContents.includes('.unref(')) continue;

          const patchedBundle = patchRendererUnsafeUnrefSites(originalContents);

          if (patchedBundle.contents !== originalContents) {
            await fsPromises.writeFile(bundlePath, patchedBundle.contents, 'utf8');
          }

          const unsafeMatches = findUnsafeTimerUnrefSites(patchedBundle.contents);
          if (unsafeMatches.length > 0) {
            const details = unsafeMatches
              .slice(0, 5)
              .map((match) => `line ${match.line}: ${match.snippet}`)
              .join('\n');

            throw new Error(
              `Renderer-unsafe timer .unref() calls remain in ${outputPath}:\n${details}`,
            );
          }
        }
      });
    },
  };
}

// Obsidian plugin folder path (set via OBSIDIAN_VAULT env var or .env.local)
const OBSIDIAN_VAULT = process.env.OBSIDIAN_VAULT;
const OBSIDIAN_PLUGIN_PATH = OBSIDIAN_VAULT && existsSync(OBSIDIAN_VAULT)
  ? path.join(OBSIDIAN_VAULT, '.obsidian', 'plugins', pluginManifest.id)
  : null;

// Plugin to copy built files to Obsidian plugin folder
const copyToObsidian = {
  name: 'copy-to-obsidian',
  setup(build) {
    build.onEnd((result) => {
      if (result.errors.length > 0) return;

      if (!OBSIDIAN_PLUGIN_PATH) return;

      if (!existsSync(OBSIDIAN_PLUGIN_PATH)) {
        mkdirSync(OBSIDIAN_PLUGIN_PATH, { recursive: true });
      }

      const files = ['main.js', 'manifest.json', 'styles.css'];
      for (const file of files) {
        if (existsSync(file)) {
          copyFileSync(file, path.join(OBSIDIAN_PLUGIN_PATH, file));
          console.log(`Copied ${file} to Obsidian plugin folder`);
        }
      }

    });
  }
};

const external = [
  'obsidian',
  'electron',
  '@codemirror/autocomplete',
  '@codemirror/collab',
  '@codemirror/commands',
  '@codemirror/language',
  '@codemirror/lint',
  '@codemirror/search',
  '@codemirror/state',
  '@codemirror/view',
  '@lezer/common',
  '@lezer/highlight',
  '@lezer/lr',
  // The MCP SDK stays external: bundling it costs ~835 KB, which exceeds the
  // bundle budget, and the installed plugin folder ships only main.js, so it
  // cannot be vendored alongside. Every import of it must therefore be lazy —
  // otherwise a missing module breaks plugin load instead of failing one feature.
  '@modelcontextprotocol/sdk/*',


  ...builtinModules,
  ...builtinModules.map(m => `node:${m}`),
];

const mainContext = await esbuild.context({
  entryPoints: ['src/main.ts'],
  bundle: true,
  plugins: [
    bundleNodeWebSocket(),
    patchSdkImportMeta,
    createPatchRendererUnsafeUnref(['main.js']),
    copyToObsidian,
  ],
  external,
  format: 'cjs',
  // Obsidian's minimum app version here ships a Chromium that supports
  // ES2022, so esbuild does not have to down-level syntax into longer forms.
  target: 'es2022',
  // Emit non-ASCII source as UTF-8 instead of \uXXXX escapes: the locale
  // bundles are CJK-heavy, and every escape costs six bytes that V8 has to
  // parse again on each cold start (measured ~40 ms per MiB of bundle).
  charset: 'utf8',
  banner: { js: licenseBanner },
  logLevel: 'info',
  minify: prod,
  sourcemap: prod ? false : 'inline',
  treeShaking: true,
  outfile: 'main.js',
});

if (prod) {
  await mainContext.rebuild();
  process.exit(0);
} else {
  await mainContext.watch();
}
