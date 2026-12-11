import assert from 'node:assert/strict';
import test from 'node:test';

import { ESLint } from 'eslint';

test('Obsidian DOM creation helpers and review rules are enforced for source files', async () => {
  const eslint = new ESLint();
  const config = await eslint.calculateConfigForFile('src/utils/fileLink.ts');

  assert.deepEqual(config.rules['obsidianmd/prefer-create-el'], [2]);
  assert.deepEqual(config.rules['obsidianmd/no-static-styles-assignment'], [2]);
  assert.deepEqual(config.rules['obsidianmd/detach-leaves'], [2]);
  assert.deepEqual(config.rules['obsidianmd/no-forbidden-elements'], [2]);
  assert.deepEqual(config.rules['obsidianmd/no-plugin-as-component'], [2]);
  assert.deepEqual(config.rules['obsidianmd/no-unsupported-api'], [2]);
  assert.deepEqual(config.rules['obsidianmd/no-view-references-in-plugin'], [2]);
  assert.deepEqual(config.rules['obsidianmd/platform'], [2]);
  assert.deepEqual(config.rules['obsidianmd/regex-lookbehind'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-base-to-string'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-redundant-type-constituents'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-unsafe-call'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-unsafe-member-access'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-unsafe-return'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/restrict-template-expressions'], [2]);
  assert.deepEqual(config.rules['@typescript-eslint/no-floating-promises'], [2, {
    checkThenables: true,
    ignoreVoid: true,
    ignoreIIFE: true,
  }]);
  assert.equal(config.linterOptions.reportUnusedDisableDirectives, 2);

  const vendorConfig = await eslint.calculateConfigForFile('src/utils/textLayout/vendor/measurement.js');
  assert.ok(vendorConfig, 'vendored layout modules must not be ESLint-ignored');
  assert.deepEqual(vendorConfig.rules['obsidianmd/platform'], [2]);
  assert.deepEqual(vendorConfig.rules['obsidianmd/no-static-styles-assignment'], [2]);
});
