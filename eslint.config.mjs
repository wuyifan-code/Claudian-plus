import js from '@eslint/js';
import tseslint from '@typescript-eslint/eslint-plugin';
import jestPlugin from 'eslint-plugin-jest';
import obsidianmd from 'eslint-plugin-obsidianmd';
import { DEFAULT_ACRONYMS } from 'eslint-plugin-obsidianmd/dist/lib/rules/ui/acronyms.js';
import { DEFAULT_BRANDS } from 'eslint-plugin-obsidianmd/dist/lib/rules/ui/brands.js';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import { defineConfig } from 'eslint/config';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const jestRecommended = jestPlugin.configs['flat/recommended'];
const tsconfigRootDir = dirname(fileURLToPath(import.meta.url));
const obsidianRuleSeverity = 'warn';

const obsidianReviewErrors = {
  'obsidianmd/detach-leaves': 'error',
  'obsidianmd/no-forbidden-elements': 'error',
  'obsidianmd/no-plugin-as-component': 'error',
  'obsidianmd/no-sample-code': 'error',
  'obsidianmd/no-static-styles-assignment': 'error',
  'obsidianmd/no-unsupported-api': 'error',
  'obsidianmd/no-view-references-in-plugin': 'error',
  'obsidianmd/platform': 'error',
  'obsidianmd/regex-lookbehind': 'error',
  'obsidianmd/sample-names': 'error',
  'obsidianmd/settings-tab/no-manual-html-headings': 'error',
  'obsidianmd/settings-tab/no-problematic-settings-headings': 'error',
};

const obsidianBaseErrors = {
  'obsidianmd/detach-leaves': 'error',
  'obsidianmd/no-forbidden-elements': 'error',
  'obsidianmd/no-sample-code': 'error',
  'obsidianmd/no-static-styles-assignment': 'error',
  'obsidianmd/platform': 'error',
  'obsidianmd/regex-lookbehind': 'error',
  'obsidianmd/sample-names': 'error',
  'obsidianmd/settings-tab/no-manual-html-headings': 'error',
  'obsidianmd/settings-tab/no-problematic-settings-headings': 'error',
  'no-eval': 'error',
  'no-implied-eval': 'error',
};

const stagedObsidianRules = {
  'obsidianmd/commands/no-command-in-command-id': obsidianRuleSeverity,
  'obsidianmd/commands/no-command-in-command-name': obsidianRuleSeverity,
  'obsidianmd/commands/no-default-hotkeys': obsidianRuleSeverity,
  'obsidianmd/commands/no-plugin-id-in-command-id': obsidianRuleSeverity,
  'obsidianmd/commands/no-plugin-name-in-command-name': obsidianRuleSeverity,
  'obsidianmd/editor-drop-paste': obsidianRuleSeverity,
  'obsidianmd/hardcoded-config-path': obsidianRuleSeverity,
  'obsidianmd/no-global-this': obsidianRuleSeverity,
  'obsidianmd/no-tfile-tfolder-cast': obsidianRuleSeverity,
  'obsidianmd/object-assign': obsidianRuleSeverity,
  'obsidianmd/prefer-abstract-input-suggest': obsidianRuleSeverity,
  'obsidianmd/prefer-active-doc': obsidianRuleSeverity,
  'obsidianmd/prefer-file-manager-trash-file': obsidianRuleSeverity,
  'obsidianmd/prefer-get-language': obsidianRuleSeverity,
  'obsidianmd/prefer-instanceof': obsidianRuleSeverity,
  'obsidianmd/prefer-window-timers': obsidianRuleSeverity,
  'obsidianmd/ui/sentence-case': [
    obsidianRuleSeverity,
    {
      ignoreWords: ['ClaudianPlus', 'Claudian Plus', 'Codex', 'OpenCode', 'Pi', 'WSL', 'MOC'],
      brands: [...DEFAULT_BRANDS, 'ClaudianPlus', 'Claudian Plus', 'Codex', 'OpenCode', 'Pi'],
      acronyms: [...DEFAULT_ACRONYMS, 'TOML', 'WSL', 'MOC'],
      ignoreRegex: ['\\.(?:claude|codex|opencode)/'],
      enforceCamelCaseLower: true,
    },
  ],
  'obsidianmd/vault/iterate': obsidianRuleSeverity,
  ...obsidianReviewErrors,
};

export default defineConfig([
  {
    ignores: [
      'dist/**',
      'node_modules/**',
      'coverage/**',
      'main.js',
    ],
  },
  js.configs.recommended,
  {
    files: ['esbuild.config.mjs', 'scripts/**/*.js', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        console: 'readonly',
        module: 'readonly',
        process: 'readonly',
      },
    },
  },
  ...tseslint.configs['flat/recommended'],
  {
    files: ['src/**/*.ts', 'tests/**/*.ts'],
    plugins: {
      'simple-import-sort': simpleImportSort,
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { args: 'none', ignoreRestSiblings: true },
      ],
      '@typescript-eslint/no-explicit-any': 'off',
      'simple-import-sort/imports': 'error',
      'simple-import-sort/exports': 'error',
    },
  },
  {
    files: ['src/**/*.ts'],
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    languageOptions: {
      parserOptions: {
        project: './tsconfig.json',
        tsconfigRootDir,
      },
    },
    plugins: {
      obsidianmd,
    },
    rules: {
      ...stagedObsidianRules,
      'obsidianmd/prefer-create-el': 'error',
      'no-eval': 'error',
      'no-implied-eval': 'error',
      '@typescript-eslint/no-base-to-string': 'error',
      '@typescript-eslint/no-duplicate-type-constituents': 'error',
      '@typescript-eslint/no-redundant-type-constituents': 'error',
      '@typescript-eslint/no-floating-promises': [
        'error',
        { checkThenables: true, ignoreVoid: true, ignoreIIFE: true },
      ],
      '@typescript-eslint/no-implied-eval': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/only-throw-error': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/restrict-template-expressions': 'error',
      '@typescript-eslint/unbound-method': 'error',
    },
  },
  {
    files: ['src/utils/textLayout/vendor/*.js'],
    linterOptions: {
      reportUnusedDisableDirectives: 'error',
    },
    languageOptions: {
      globals: {
        OffscreenCanvas: 'readonly',
        activeDocument: 'readonly',
        createEl: 'readonly',
        createSpan: 'readonly',
        document: 'readonly',
        performance: 'readonly',
      },
    },
    plugins: {
      obsidianmd,
    },
    rules: {
      ...obsidianBaseErrors,
    },
  },
  {
    files: [
      'src/core/**/*.ts',
      'src/providers/*/runtime/**/*.ts',
      'src/features/inline-edit/InlineEditService.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['./ui', './ui/*', '../ui', '../ui/*'],
              message: 'Service and shared modules must not import UI modules.',
            },
            {
              group: ['./ClaudianPlusView', '../ClaudianPlusView'],
              message: 'Service and shared modules must not import the view.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    ...jestRecommended,
    rules: {
      ...jestRecommended.rules,
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
]);
