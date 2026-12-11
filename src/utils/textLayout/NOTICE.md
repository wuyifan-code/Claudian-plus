# Vendored text layout engine

`vendor/` is a copy of the Pretext text-layout engine, taken from the
`obsidian-pretext` plugin (author: wuyifan-code, MIT) at
`.obsidian/plugins/obsidian-pretext/lib/pretext/`.

- Original files: `analysis.js`, `measurement.js`, `bidi.js`, `line-break.js`,
  `layout.js` (`lib/pretext/bundle.js` is the IIFE build of the same modules and
  is not vendored, so the bundler can tree-shake).
- `bidi.js` is itself forked from pdf.js via Sebastian's text-layout; it is only
  reached by the `prepareWithSegments` path this plugin does not use.

Local changes, applied when copying:

1. ESM specifiers rewritten from `'./x.js'` to `'./x'`.
2. Kept as `.js` modules (no `// @ts-nocheck` `.ts` wrapper) so type-aware
   community-review ESLint rules do not flag untyped internals as `any`, and
   `eslint.config.mjs` lints `src/utils/textLayout/vendor/*.js` directly.
3. One header comment naming this notice.
4. Community-directory review compliance: `measurement.js` uses Obsidian's
   `Platform.isSafari` instead of `navigator.userAgent`, uses `activeDocument`,
   creates offscreen DOM elements via `createEl`/`createSpan`, and sets styles
   through `setCssProps`; `bidi.js` removes the external `unicorn/no-new-array`
   suppression comment. Behaviour on every Obsidian target is unchanged.

Do not edit vendored files for other reasons. Adapt instead in
`../vendorBridge.ts`, which is the only module that calls into them and the
only place that must change if the upstream engine API moves.
