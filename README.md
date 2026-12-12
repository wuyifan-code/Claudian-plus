<p align="center">
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by-dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" width="121" height="20"></a>
</p>

<p align="right">
  <a href="README_ZH.md">简体中文</a> | <b>English</b>
</p>

<p align="center">
  <img src="docs/assets/readme-hero.svg" alt="Claudian Plus — Local-first multi-agent workspace for Obsidian. Seven coding agents in one sidebar, native Obsidian DOM UI, three-tier sandbox, zero telemetry, and a global MEMORY.md file capped at 200 lines and 6,000 characters." width="100%">
</p>

<p align="center">
  <a href="https://github.com/wuyifan-code/Claudian-plus/releases"><img src="https://img.shields.io/github/v/release/wuyifan-code/Claudian-plus?display_name=tag&sort=semver&style=flat-square&color=262626" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT%20%7C%20AGPL--3.0-262626?style=flat-square" alt="License"></a>
  <a href="https://obsidian.md/"><img src="https://img.shields.io/badge/obsidian-1.11.4%2B%20desktop-262626?style=flat-square" alt="Requires Obsidian 1.11.4 or later, desktop only"></a>
  <a href="https://github.com/wuyifan-code/Claudian-plus/actions"><img src="https://img.shields.io/github/actions/workflow/status/wuyifan-code/Claudian-plus/ci.yml?branch=main&label=checks&style=flat-square&color=262626" alt="CI status"></a>
  <img src="https://img.shields.io/badge/telemetry-none-262626?style=flat-square" alt="No telemetry">
</p>

**Claudian Plus** embeds seven local coding agents into your Obsidian desktop sidebar — **Codex** by default, alongside **Claude Code**, **Antigravity (Gemini)**, **DeepSeek Harness**, **Kimi**, **OpenCode**, and **Pi** — all sharing one session model, one interactive UI renderer, and one local-first security boundary.

> **Latest (`3.2.9`)**: Clears the `3.2.8` Obsidian Community Directory automated review blocker and warnings (plus full `recommendedWithLocalesEn` error parity and release gates), adds vault-local embedded note widget state restoration across Obsidian restarts, adds verbatim vault quote verification with line-jump navigation and `@Pick` checklist selection, fixes Linux CI test failures (`jest-environment-jsdom` + POSIX `.cmd` shim resolution + `syncVault` fixture isolation), and upgrades `@hono/node-server` (`>=2.1.6`), building on `3.2.8`'s unified CLI status cards, segmented context bar, 10-locale settings, and AST-enforced zero-cycle architecture. [Changelog](CHANGELOG.md) · [All releases](https://github.com/wuyifan-code/Claudian-plus/releases)

---

## Quick Start (3 Minutes)

1. **Install the plugin** (Obsidian **1.11.4+**, desktop only):
   - Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/wuyifan-code/Claudian-plus/releases/latest).
   - Place all three files inside `<your-vault>/.obsidian/plugins/claudian-plus/`.
   - Open **Settings → Community plugins**, reload the list, and enable **Claudian Plus**.
2. **Verify a CLI engine**:
   - Open **Settings → Claudian Plus** and pick a provider tab (**Codex** and **Claude Code** are enabled by default; the other five are opt-in).
   - Each provider card probes your environment automatically (`checking` / `found` / `missing`), displays its version and resolution source (`auto` / `custom`), and accepts bare command names (e.g. `codex`, `claude`) or explicit paths with a one-click **Detect** button.
3. **Choose a safety tier & send your first turn**:
   - Open the Claudian Plus sidebar, confirm the **Sandbox** tier on the composer toolbar (`read-only` / `workspace` / `full access`), reference notes with `@note` or `@folder`, and send your prompt.

<details>
<summary>Build from source (Node.js 24)</summary>

Requires **Node.js 24** (`>=24 <25`) and at least one supported agent CLI ([Codex](https://github.com/openai/codex), [Claude Code](https://claude.ai/claude-code), [Antigravity](https://github.com/google/antigravity), [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness), [Kimi](https://github.com/MoonshotAI/kimi-cli), [OpenCode](https://opencode.ai/), or [Pi](https://github.com/badlogic/pi-mono)).

```bash
git clone https://github.com/wuyifan-code/Claudian-plus.git && cd Claudian-plus
npm ci && npm run typecheck && npm run build
```

Configure `OBSIDIAN_VAULT` in `.env.local` (or place the checkout under `<vault>/.dev/claudian-enhanced`) and `npm run build` automatically copies `main.js`, `styles.css`, and `manifest.json` into `.obsidian/plugins/claudian-plus/`.

</details>

---

## 01 / Architecture & Multi-Provider Workspace

<p align="center">
  <img src="docs/assets/architecture-diagram.svg" alt="Three layers with AST-enforced one-way dependencies: Vault & UI surface feeds a Provider-neutral core (Global MEMORY.md, Session & Feedback Bus, Tool & Sandbox kernel), which dispatches to Codex, Claude Code, Antigravity, DeepSeek Harness, Kimi, OpenCode, and Pi." width="100%">
</p>

| What matters | Typical AI plugin | Claudian Plus |
| :--- | :--- | :--- |
| **Provider lock-in** | One vendor or API wrapper | Seven local CLI/SDK/ACP/RPC agents over one session model |
| **Sandboxing** | Single on/off auto-approve toggle | Three-tier sandbox (`read-only` / `workspace` / `full access`) enforced per provider |
| **Failure handling** | Disappearing toast notifications | Persistent turn errors, header activity drawer, retry actions, redacted diagnostics |
| **Rich output** | Plain Markdown or sandboxed iframes | 54 native Obsidian DOM widgets rendered in chat and directly inside notes |
| **Data ownership** | Cloud-indexed histories | Settings, sessions, and `MEMORY.md` stay as local files under your control |

### Supported Providers

Capabilities are declared explicitly per provider (`ProviderCapabilities`) and surfaced directly in the UI — features never silently assume provider parity.

| Provider | Default | Transport | Highlighted Capabilities |
| :--- | :--- | :--- | :--- |
| **Codex CLI** | Enabled | `codex app-server` | Default model `gpt-5.6-sol`, native Windows/WSL target, plan mode, fork, turn steering, shared skills, images |
| **Claude Code** | Enabled | Claude Agent SDK | Thinking-chain folding, plan mode, rewind, fork, slash commands, MCP tools, images |
| **Antigravity (Gemini)** | Opt-in | `agy` CLI / ACP | CLI model catalog (`agy models` / `agy acp`), per-model reasoning effort |
| **DeepSeek Harness** | Opt-in | HTTP Remote + WebSocket mux | Native npm CLI (Node.js on `PATH`) or Desktop Electron runtime, native catalog, per-model reasoning, native history ([guide](src/providers/dsh/README.md)) |
| **Kimi** | Opt-in | ACP | Model/command discovery, per-tool approval, MCP tools, image attachments |
| **OpenCode** | Opt-in | ACP (isolated sidecar) | Plan mode, command discovery, shared skills, image attachments |
| **Pi** | Opt-in | RPC (bundled TypeBox) | Zero external runtime dependency beyond Node built-ins, fork, turn steering, shared skills, images |

---

## 02 / Native Generative Interfaces (`claudian-ui`)

Agents can respond with a fenced ` ```claudian-ui ` (or `openui`) program that renders as **native Obsidian DOM** — no `iframe`, no `innerHTML`, colors constrained to theme tokens or hex literals, and deterministic replay across all seven providers.

- **54 widgets across 7 groups**: layout (`Col`, `Row`, `Box`, `Grid`, `Card`, `Divider`, `Spacer`), text & markdown (`Title`, `Text`, `Caption`, `Badge`, `Code`, `Quote`, `List`, `ListItem`, `Link`, `Icon`, `Markdown`, `Math`, `Progress`), data (`Table`, `Chart`, `Sparkline`, `Diagram`), interactive inputs (`Button`, `Input`, `Slider`, `Select`, `Checkbox`, `SegmentedControl`, `ChoiceCards`, `RadioGroup`, `Switch`, `TextArea`, `NumberStepper`, `DatePicker`, `IconButton`, `Pressable`, `Form`), structure (`Tabs`, `Accordion`, `Steps`, `Timeline`, `Callout`, `Stat`, `Reveal`), learning (`Flashcard`, `Quiz`, `Checklist`), and Obsidian-native blocks (`NoteLink`, `NoteCard`, `Mermaid`, `Image`, `Tag`).
- **Local reactivity & actions**: **25 pure `@functions`** (plus `@Each`) and **8 actions** (`@Set`, `@Reset`, `@Toggle`, `@ToAssistant`, `@OpenUrl`, `@Copy`, `@OpenNote`, `@InsertToNote`). `Quote(text, cite)` verifies verbatim excerpts against cited vault notes and jumps straight to the matched line; `@Pick` pairs with `Checklist` to export or continue with chosen items. `Form` packs bound values into one turn; `Quiz` and `Checklist` grade locally without spending tokens.
- **Persistent widget state**: Selections, sliders, and checkboxes survive reloads and history replay (**16 KiB** per block, **64 KiB** per session).
- **Embeddable inside Markdown notes**: Click **Insert into note** on any chat widget block (or render `claudian-ui` / `openui` fences directly in notes, up to **200,000** chars). Embedded note widgets restore saved values after reopening Obsidian on the same device when the note path, fence position, and program still match. Obsidian keeps the 64 most recently changed blocks in vault-local storage, up to 16 KiB per block. The renderer reserves layout height before mounting via vendored [Pretext](NOTICE) text measurement. `@InsertToNote` requires explicit preview confirmation when enabled (off by default).

---

## 03 / Reliability, Multi-Window & Long Sessions

- **Windows & conversations stay distinct**: Opening a second chat window reveals a header **window chip + popover** to switch windows, close individual tabs, right-click to close others or rename, and reopen recently closed conversations in one click. Hitting the tab limit opens a "close one first" picker instead of dropping your request.
- **Zero silent failures**: Errors render directly under the failing turn until your next prompt and collect in the header bell **activity log** (`Open activity log`), with 5-second deduplication (`×N`), actionable buttons (**Retry** / **Open Settings**), and redacted **Copy diagnostics** (strips absolute paths, `sk-` keys, Bearer headers, and named secrets).
- **Ergonomics for 1,000-turn sessions**:
  - Virtualized question-rail navigator keyed by message ID (hover peak scaling: `2.6×` / `1.7×` / `1.25×`).
  - Contiguous thinking and tool runs fold into a single `Execution details` row.
  - Closed-block DOM caching + `streamingPlainTextFastPath` so streaming appends plain prose without re-parsing the full message every frame.
  - Segmented **context capacity** pill bar + hover usage card, plugin-owned chat font size (*Follow theme* or `13–20 px`), and independent left/right transcript padding sliders (`0–80 px`).

---

## 04 / Global Memory, Vault Context & Canvas

- **Global Markdown memory (`~/.claudian-plus/MEMORY.md`)**: Kept as plain Markdown in your home directory (with `.bak` backup), bounded by **200 lines** (adjustable `50–400` in **Settings → Memory**) and **6,000 characters**.
- **Zero extra distillation calls**: Models update memory by emitting fenced `claudian-memory` directives (`add` / `replace` / `remove`) at the end of a turn — automatically applied with an instant **Undo** action, and always viewable, editable, or clearable in **Settings → Memory**.
- **Vault & Canvas integration**:
  - Mention `@note` / `@folder`, drag files into the context tray, or share active-note ambient context (`32,000`-char default cap).
  - Run editor commands to summarize notes, suggest tags, generate topic MOCs, or perform inline AI edits (`Inline edit with AI`).
  - Right-click Obsidian Canvas nodes to analyze selections, expand outlines, find related/neighbor notes, and undo the last Canvas write (`Undo last canvas write`).

---

## 05 / Privacy, Storage & Commands

### Local Storage Layout

```text
<your-vault>/
├── .claudian-plus/
│   ├── claudian-plus-settings.json    # Shared settings & per-provider configs
│   ├── sessions/*.meta.json           # Session metadata & persisted widget UI state
│   └── archived-legacy/               # Non-destructive archive of migrated .claudian/.claude data
└── .obsidian/plugins/claudian-plus/   # main.js, manifest.json, styles.css, data.json

~/.claudian-plus/
├── MEMORY.md                          # Global plain-Markdown memory (max 200 lines / 6,000 chars)
└── MEMORY.md.bak                      # Automatic backup before memory mutations
```

- **Zero telemetry**: No analytics or tracking code exists under `src/`. Data only leaves your machine through the CLI/agent engines you configure.
- **External links disclosure**: The plugin issues no background HTTP calls to third-party servers. Optional reference links shown in Settings (`github.com`, `mp.weixin.qq.com`) open in your browser only when explicitly clicked.
- **Non-destructive upgrades**: Legacy `.claudian/` and `.claude/` plugin configs are migrated by copy and archived into `.claudian-plus/archived-legacy/`, and provider settings merge rather than clobber existing keys.

### Obsidian Commands

All 13 built-in commands register without default hotkeys so they never conflict with your existing Obsidian bindings:

| Command | Purpose |
| :--- | :--- |
| `Open chat view` | Open or focus the Claudian Plus workspace pane |
| `Open activity log` | Open the panel's feedback and diagnostic history drawer |
| `New tab` | Open a new task window |
| `New session (in current tab)` | Start a fresh conversation inside the active window |
| `Close current tab` | Close the active task window (conversation remains saved) |
| `Quick agent input` | Send a prompt from anywhere using the active editor selection |
| `Inline edit with AI` | Edit selected Markdown text in place |
| `Summarize current note` | Generate a structured summary of the active note |
| `Suggest tags for current note` | Suggest relevant tags from the active note's content |
| `Create MOC for topic` | Generate a Map of Content note for a chosen topic |
| `Undo last canvas write` | Revert the latest approved Canvas modification |
| `Check provider CLI health` | Inspect enabled provider CLIs for availability and diagnostics |
| `Copy startup diagnostics` | Copy startup timing breakdown for troubleshooting |

---

## 06 / Development, Upstream & Community

```bash
npm run dev                  # Build CSS + esbuild watch mode
npm run typecheck            # TypeScript strict check
npm run lint                 # ESLint (Obsidian + TypeScript rules)
npm run test                 # 450 Jest suites + architecture/release/compliance checks
npm run test:architecture    # AST import-graph & zero-cycle boundary gate
npm run check:performance    # Production bundle budget & cold evaluation check
```

### Upstream & Contributors

Claudian Plus stands on two upstream open-source projects:

| Project | Author | License | Contribution |
| :--- | :--- | :--- | :--- |
| **[Claudian](https://github.com/YishenTu/claudian)** | [Yishen Tu](https://github.com/YishenTu) | MIT | Obsidian agent workspace, provider abstraction, session model |
| **[Codian](https://github.com/BCS1037/codian)** | [BCS1037 / BCS](https://github.com/BCS1037) | AGPL-3.0 | Live Composer, file browser actions, skills management, provider settings |

*Original and Claudian-derived code is **MIT**; Codian-derived code retains **AGPL-3.0** obligations. See [LICENSE](LICENSE) and [NOTICE](NOTICE).*

| Contributor | Reported in | Contribution |
| :--- | :--- | :--- |
| **[Mofusigil](https://github.com/Mofusigil)** | [PR #5](https://github.com/wuyifan-code/Claudian-plus/pull/5) | Traced Codex fork failures to `thread/rollback` on paginated threads and verified inclusive `lastTurnId` boundaries (`3.1.0`, `5ac19e8e`) |
| **[miemiecaigou](https://github.com/miemiecaigou)** | [#9](https://github.com/wuyifan-code/Claudian-plus/issues/9)–[#13](https://github.com/wuyifan-code/Claudian-plus/issues/13) | Identified caret-color specificity conflicts, duplicate-tab and split-block history layout issues, cold-start console flash, and Antigravity usage normalization |

> **在递归中遇见更深的自己** (Discovering a deeper self within recursion)

- **Issues & ideas:** [GitHub Issues](https://github.com/wuyifan-code/Claudian-plus/issues)
- **WeChat Official Account:** 「递归识海」 · [Follow 递归识海](https://mp.weixin.qq.com/s/m2AVQl2PdXERGmIrx4jiuA)
