import { readdirSync, readFileSync, statSync } from 'fs';
import { join, relative } from 'path';

const STYLE_DIR = join(__dirname, '..', '..', '..', 'src', 'style');

// Files allowed to define palette/surface/tier literals and raw Obsidian aliases:
// - variables.css: design system scales, provider brand colors, Obsidian aliases
// - tokens.css: semantic alias definitions and fallback literals inside var()
const ALLOWLIST = new Set(['base/variables.css', 'base/tokens.css']);

function collectCssFiles(dir: string, base: string = dir): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectCssFiles(full, base));
    } else if (entry.endsWith('.css') && entry !== 'index.css') {
      out.push(relative(base, full).split('\\').join('/'));
    }
  }
  return out;
}

function readStrippedModules(): Array<{ file: string; stripped: string }> {
  return collectCssFiles(STYLE_DIR)
    .filter((file) => !ALLOWLIST.has(file))
    .map((file) => ({
      file,
      stripped: readFileSync(join(STYLE_DIR, file), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, ''),
    }));
}

function findOffenders(pattern: RegExp): string[] {
  return readStrippedModules()
    .filter(({ stripped }) => pattern.test(stripped))
    .map(({ file }) => file);
}

// Flag hex literals, and rgb()/rgba() only when the first argument is a
// numeric literal (rgba(var(--x-rgb), 0.1) token composition is fine).
const HEX = /#[0-9a-fA-F]{3,8}\b/;
const NUMERIC_RGB = /rgba?\(\s*\d/;
const OBSIDIAN_RADIUS_OR_SHADOW = /(?:^|[^a-zA-Z0-9_-])--(?:radius-(?:s|m|l|xl|pill)|shadow-[sml])\b/;
const OBSIDIAN_FONT_UI = /(?:^|[^a-zA-Z0-9_-])--font-ui-[a-z-]+\b/;
const RAW_Z_INDEX = /\bz-index\s*:\s*-?\d+\b/;
const RAW_FONT_SIZE_UNIT = /\bfont-size\s*:\s*[^;{}]*\b\d+(?:\.\d+)?(?:px|rem)\b/i;

describe('style token migration ratchet', () => {
  it('no style module outside the allowlist uses hard-coded colors', () => {
    const offenders = readStrippedModules()
      .filter(({ stripped }) => HEX.test(stripped) || NUMERIC_RGB.test(stripped))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it('no style module outside the allowlist bypasses shared radius or shadow tokens', () => {
    expect(findOffenders(OBSIDIAN_RADIUS_OR_SHADOW)).toEqual([]);
  });

  it('no style module outside the allowlist uses raw --font-ui-* tokens', () => {
    expect(findOffenders(OBSIDIAN_FONT_UI)).toEqual([]);
  });

  it('no style module outside the allowlist uses bare numeric z-index literals', () => {
    expect(findOffenders(RAW_Z_INDEX)).toEqual([]);
  });

  it('no style module outside the allowlist uses px or rem font-size literals', () => {
    expect(findOffenders(RAW_FONT_SIZE_UNIT)).toEqual([]);
  });
});
