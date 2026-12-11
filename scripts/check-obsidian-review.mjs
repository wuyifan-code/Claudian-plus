#!/usr/bin/env node

import { ESLint } from 'eslint';
import obsidianmd from 'eslint-plugin-obsidianmd';
import { defineConfig } from 'eslint/config';
import path from 'node:path';
import process from 'node:process';

const repoRoot = process.cwd();
const jsonPluginEntry = obsidianmd.configs.recommendedWithLocalesEn.find(
  (entry) => entry.plugins && 'json' in entry.plugins,
);

const codeConfig = defineConfig([
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'main.js',
      'styles.css',
      'tests/**',
      'scripts/**',
      'lumen-showcase/**',
      'lumen-site/**',
      'esbuild.config.mjs',
      'eslint.config.mjs',
      'jest.config.js',
    ],
  },
  ...obsidianmd.configs.recommendedWithLocalesEn,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      parserOptions: {
        project: path.join(repoRoot, 'tsconfig.json'),
        tsconfigRootDir: repoRoot,
      },
    },
  },
]);

const codeEslint = new ESLint({
  cwd: repoRoot,
  overrideConfigFile: true,
  overrideConfig: codeConfig,
});

const results = await codeEslint.lintFiles([
  'src/**/*.ts',
  'src/utils/textLayout/vendor/*.js',
  'package.json',
]);

if (jsonPluginEntry) {
  const manifestEslint = new ESLint({
    cwd: repoRoot,
    overrideConfigFile: true,
    overrideConfig: [
      {
        files: ['manifest.json'],
        language: 'json/json',
        plugins: {
          json: jsonPluginEntry.plugins.json,
          obsidianmd,
        },
        rules: {
          'obsidianmd/validate-manifest': 'error',
        },
      },
    ],
  });
  results.push(...(await manifestEslint.lintFiles(['manifest.json'])));
}

const errors = [];
let warnings = 0;

for (const file of results) {
  const rel = path.relative(repoRoot, file.filePath).replace(/\\/g, '/');
  for (const msg of file.messages) {
    if (msg.severity === 2) {
      errors.push(`${rel}:${msg.line}:${msg.column} [${msg.ruleId ?? 'parse-error'}] ${msg.message}`);
    } else if (msg.severity === 1) {
      warnings += 1;
    }
  }
}

if (errors.length > 0) {
  process.stderr.write(`Obsidian community-review lint failed with ${errors.length} error(s):\n`);
  for (const line of errors) {
    process.stderr.write(`  ${line}\n`);
  }
  process.exitCode = 1;
} else {
  process.stdout.write(`Obsidian community-review lint passed: 0 errors (${warnings} advisory warnings)\n`);
}
