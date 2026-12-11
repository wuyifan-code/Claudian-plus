import assert from 'node:assert/strict';
import test from 'node:test';

import { ESLint } from 'eslint';

test('Obsidian DOM creation helpers and review rules are enforced for source files', async () => {
  const eslint = new ESLint();
  const config = await eslint.calculateConfigForFile('src/utils/fileLink.ts');

  assert.deepEqual(config.rules['obsidianmd/prefer-create-el'], [2]);
  assert.deepEqual(config.rules['obsidianmd/no-static-styles-assignment'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-redundant-type-constituents'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-floating-promises'], [2, {
    checkThenables: true,
    ignoreVoid: true,
    ignoreIIFE: true,
  }]);
  assert.equal(config.linterOptions.reportUnusedDisableDirectives, 2);
});
