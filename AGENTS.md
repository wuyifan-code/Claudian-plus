# AGENTS.md

## Project

Claudian Plus is an Obsidian plugin that embeds provider-backed coding agents in a sidebar and inline-edit flow. Codex is the default provider. Claude, OpenCode, Pi, Kimi, Antigravity, and DSH are optional providers that plug into the same conversation model through `Conversation.providerId` and opaque provider-owned `providerState`. The `src/providers/acp/` directory is a shared protocol layer for the ACP-based providers (OpenCode, Kimi).

Do not assume provider parity. Check each provider's `capabilities.ts`, `registration.ts`, and UI config before wiring shared behavior.

## Instruction Map

- This file is the canonical cross-agent guide. Keep shared instructions here.
- `CLAUDE.md` files should import the nearest `AGENTS.md`; do not duplicate shared guidance there.
- Before editing a scoped area, read its nearest scoped guide:
  - `src/core/AGENTS.md`
  - `src/features/chat/AGENTS.md`
  - `src/features/settings/AGENTS.md`
  - `src/providers/acp/AGENTS.md`
  - `src/providers/antigravity/AGENTS.md`
  - `src/providers/claude/AGENTS.md`
  - `src/providers/codex/AGENTS.md`
  - `src/providers/dsh/AGENTS.md`
  - `src/providers/kimi/AGENTS.md`
  - `src/providers/opencode/AGENTS.md`
  - `src/providers/pi/AGENTS.md`
  - `src/style/AGENTS.md`

## UX Program (3.2.7 – 3.2.20)

The plugin is in a 14-release UX polish program: no new feature surface, no major version bump.

- **Entry point:** [`docs/ux/README.md`](docs/ux/README.md) — status, 30-second handoff, DoR/DoD.
- **Contract:** [`docs/ux/contract.md`](docs/ux/contract.md) — 10 rules every UI change must satisfy.
- **Roadmap:** [`docs/ux/roadmap.md`](docs/ux/roadmap.md) — per-version scope, schedule, acceptance.
- **Baseline:** [`docs/ux/baseline.md`](docs/ux/baseline.md) — ratchet limits; counts may only decrease.
- **Current release:** [`docs/ux/releases/3.2.10.md`](docs/ux/releases/3.2.10.md) (not started; deferred from 3.2.8 / 3.2.9) — 3.2.9 shipped 2026-12-12.

Before changing UI, read the contract and the current release card. Work outside that version's theme goes to `docs/ux/backlog.md`, not into the same change.

Feedback for the chat surface goes through `src/shared/feedback/` (`feedbackBus`), never a raw `new Notice(`; `tests/unit/ux/notice-ratchet.test.ts` enforces the ceilings in `tests/fixtures/ux-baseline.json`. Lower a file's ceiling in the same change that migrates it.

## Commands

```bash
npm run dev
npm run build
npm run typecheck
npm run lint
npm run lint:fix
npm run test
npm run test:watch
npm run test:coverage
```

Use focused commands while iterating. Before handing off code changes, run the narrowest meaningful verification plus broader checks when the change touches shared behavior. The default full check is:

```bash
npm run typecheck && npm run lint && npm run test && npm run build
```

Tests mirror `src/` under `tests/unit/` and `tests/integration/`.

`main.js` is a build product and is not tracked. `styles.css` and `versions.json` are build products that **are** tracked for distribution: regenerate them with `npm run build:css` and `npm run version`, never edit them by hand.

## Architecture

| Area | Ownership |
| --- | --- |
| `src/app/` | Shared settings defaults and plugin-level storage helpers |
| `src/core/` | Provider-neutral runtime, registry, storage, tool, and type contracts |
| `src/providers/*/` | Provider adaptors, provider-owned runtime protocol, history, storage, settings, and UI |
| `src/features/chat/` | Sidebar chat orchestration against provider-neutral contracts |
| `src/features/inline-edit/` | Inline edit modal and provider-backed edit services |
| `src/features/settings/` | Shared settings shell and provider tab assembly |
| `src/shared/` | Reusable UI components |
| `src/style/` | Modular CSS built into `styles.css` |

The feature layer depends on `core/` contracts, not provider internals. Provider-specific session fields belong behind typed helpers in the owning provider directory.

## Provider Rules

- Prefer provider-native behavior over local reimplementation. Adapt provider output at the boundary instead of shadowing provider features.
- Keep live streaming and history replay responsibilities separate. Live output should come from the provider runtime protocol when available; provider transcript files are the replay source.
- New provider behavior must be expressed through registries and capabilities: `ProviderRegistry`, `ProviderWorkspaceRegistry`, `ProviderChatUIConfig`, provider capabilities, and provider-owned settings reconciliation.
- Model, permission, plan-mode, command, MCP, skill, and subagent behavior is provider-specific unless the core contract explicitly makes it shared.
- When provider behavior is uncertain, inspect real runtime output first. Put throwaway scripts, traces, and handoff notes in `.context/`.

## Storage

| Path | Contents |
| --- | --- |
| `.claudian-plus/claudian-plus-settings.json` | Shared Claudian Plus settings and provider-specific configuration |
| `.claudian-plus/sessions/*.meta.json` | Provider-neutral session metadata |
| `.claudian/` | Legacy Claudian data, read for migration compatibility |
| `.claude/settings.json` | Claude Code-compatible project settings, permissions, and plugin overrides |
| `.claude/mcp.json` | Claudian Plus-managed MCP servers for Claude |
| `.claude/commands/**/*.md` | Claude slash commands |
| `.claude/skills/*/SKILL.md` | Claude skills |
| `.claude/agents/*.md` | Claude vault agents |
| `.codex/skills/*/SKILL.md` | Codex vault skills |
| `.agents/skills/*/SKILL.md` | Alternate Codex vault skill root |
| `.codex/agents/*.toml` | Codex vault subagent definitions |
| `.opencode/agent`, `.opencode/agents` | OpenCode agent definitions |
| `.pi/agent/sessions/` | Pi vault-local sessions |
| `~/.claude/projects/{vault}/*.jsonl` | Claude-native transcripts |
| `~/.codex/sessions/**/*.jsonl` | Codex-native transcripts |
| `~/.pi/agent/sessions/` | Pi user-level sessions |

## Development Rules

- Use `rg` or `rg --files` for repo searches.
- Write code, comments, identifiers, commit messages, and code blocks in English.
- Keep comments sparse. Explain non-obvious intent, protocol constraints, or invariants; do not narrate obvious code.
- Do not use `console.*` in production code.
- Preserve user data and provider-native files. Settings writers should merge with existing provider-owned data instead of clobbering it.
- Put non-committed notes, handoff files, traces, and throwaway scripts in `.context/`.
- Do not add new production dependencies without a clear need and an explicit tradeoff.
- Release history lives in `CHANGELOG.md` and `CHANGELOG_ZH.md`. Both READMEs document current behaviour only, and must be edited in lockstep.

## TDD Workflow

- For new behavior or bug fixes, write or update the failing test first in the mirrored `tests/` path.
- Make the narrowest implementation change that passes the focused test.
- Refactor after the test is green, preserving the provider and feature ownership boundaries above.
- If a change cannot be tested directly, document why and cover the closest stable contract instead.

## Review Expectations

- Findings first: correctness, regression risk, API or contract ambiguity, and missing tests.
- Treat maintainability issues as real findings when they increase future change cost or failure risk.
- Call out duplicated logic, unclear ownership, and tight coupling with a concrete refactoring direction.
