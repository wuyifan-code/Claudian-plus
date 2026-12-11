import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

const srcDir = join(process.cwd(), 'src');
const vendorDir = join(srcDir, 'utils', 'textLayout', 'vendor');

const RESTRICTED_DISABLE_PATTERNS = [
  /(?:^|[\s,])obsidianmd\//,
  /(?:^|[\s,])no-console(?=$|[\s,])/,
  /(?:^|[\s,])no-restricted-globals(?=$|[\s,])/,
  /(?:^|[\s,])@typescript-eslint\/no-restricted-imports(?=$|[\s,])/,
  /(?:^|[\s,])no-alert(?=$|[\s,])/,
  /(?:^|[\s,])@typescript-eslint\/no-deprecated(?=$|[\s,])/,
  /(?:^|[\s,])@typescript-eslint\/no-explicit-any(?=$|[\s,])/,
  /(?:^|[\s,])@microsoft\/sdl\/no-document-write(?=$|[\s,])/,
  /(?:^|[\s,])no-eval(?=$|[\s,])/,
  /(?:^|[\s,])@microsoft\/sdl\/no-inner-html(?=$|[\s,])/,
];

function walkSourceFiles(dir) {
  const entries = readdirSync(dir);
  const files = [];
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      files.push(...walkSourceFiles(full));
    } else if (name.endsWith('.ts') || name.endsWith('.js')) {
      files.push({ rel: relative(process.cwd(), full), source: readFileSync(full, 'utf8') });
    }
  }
  return files;
}

function vendorSources() {
  return readdirSync(vendorDir)
    .filter((name) => name.endsWith('.js') || name.endsWith('.ts'))
    .map((name) => ({ name, source: readFileSync(join(vendorDir, name), 'utf8') }));
}

test('source files do not disable Obsidian-restricted ESLint rules', () => {
  for (const { rel, source } of walkSourceFiles(srcDir)) {
    const lines = source.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(/eslint-disable(?:-next-line|-line)?(?:\s+(.+?))?\s*(?:\*\/\s*)?$/);
      if (!match || !lines[i].includes('eslint-disable')) continue;
      const body = (match[1] ?? '').replace(/\s*\*\/\s*$/, '').replace(/\s+--\s+.*$/, '').trim();
      assert.ok(body.length > 0, `${rel}:${i + 1} uses an unlimited eslint-disable directive`);
      for (const pattern of RESTRICTED_DISABLE_PATTERNS) {
        assert.doesNotMatch(
          body,
          pattern,
          `${rel}:${i + 1} disables an Obsidian community-review restricted rule (${body})`,
        );
      }
    }
  }
});

test('vendored layout code does not sniff the browser with navigator', () => {
  for (const { name, source } of vendorSources()) {
    assert.doesNotMatch(
      source,
      /\bnavigator\s*\.\s*(?:userAgent|vendor)\b/,
      `${name} must use Obsidian's Platform API instead of navigator`,
    );
  }
});

test('vendored layout code uses Obsidian DOM helpers instead of document.createElement', () => {
  for (const { name, source } of vendorSources()) {
    assert.doesNotMatch(
      source,
      /\bdocument\s*\.\s*createElement\s*\(/,
      `${name} must use createEl/createSpan helpers instead of document.createElement`,
    );
  }
});

test('vendored layout code does not assign inline styles directly', () => {
  for (const { name, source } of vendorSources()) {
    assert.doesNotMatch(
      source,
      /\.style\.[A-Za-z]+\s*=(?!=)/,
      `${name} must use setCssProps or setCssStyles instead of style property assignment`,
    );
  }
});

test('vendored layout modules stay plain JS without @ts-nocheck or external plugin disables', () => {
  const entries = readdirSync(vendorDir);
  assert.ok(entries.some((name) => name.endsWith('.js')), 'vendor directory must contain .js modules');
  for (const { name, source } of vendorSources()) {
    assert.ok(!name.endsWith('.ts'), `${name} should stay .js to avoid type-checked unsafe-any review errors`);
    assert.doesNotMatch(source, /@ts-nocheck/, `${name} must not carry @ts-nocheck`);
    assert.doesNotMatch(source, /eslint-disable[^\r\n]*\bunicorn\//, `${name} must not reference unregistered unicorn plugin rules`);
  }
});

test('every lint directive in the vendored layout code carries a description', () => {
  for (const { name, source } of vendorSources()) {
    for (const line of source.split('\n')) {
      if (!line.includes('eslint-disable-next-line')) continue;
      assert.match(
        line,
        /eslint-disable-next-line\s+\S+(?:\s+\S+)*\s+--\s+\S/,
        `${name} has an eslint-disable directive without a "-- description"`,
      );
    }
  }
});
