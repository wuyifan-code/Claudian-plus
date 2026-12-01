# Settings Feature

`src/features/settings/` owns the settings tab interface for Claudian Plus.

## Architecture

- `ClaudianPlusSettings.ts`: Thin `PluginSettingTab` navigation, search, debounce, and provider-subpage shell.
- `sections/`: Cohesive category renderers and static search catalog wired via the narrow `SettingsSectionContext` contract:
  - `sections/types.ts`: Narrow host callback contract (`SettingsSectionContext`) passed to category renderers.
  - `sections/settingsSearchCatalog.ts`: Static i18n-backed search catalog for settings jump-and-highlight.
  - `sections/GeneralSettingsSection.ts`: General, AI Behavior, Title Generation, Security/Approved Actions, and Auxiliary Requests settings.
  - `sections/AppearanceSettingsSection.ts`: Layout, placement, outline, animations, streaming, and rendering toggles.
  - `sections/MemorySettingsSection.ts`: Global memory enablement, line limits, status, and edit/clear actions.
  - `sections/WorkspaceAdvancedSections.ts`: Providers overview, workspace paths/environment, advanced input/hotkeys/about, hidden provider commands, and custom model context limits/aliases.
- `settingsTree.ts`: Pure category tree model defining top-level categories (`general`, `appearance`, `memory`, `providers`, `agents-skills`, `workspace`, `advanced`) and dynamically nesting enabled providers as subpages.
- `settingsSearch.ts`: In-memory substring search indexing setting names and descriptions for quick navigation and jump-and-highlight.
- `keyboardNavigation.ts`: Keyboard navigation helper for the settings tab strip and category tree.
- `WorkspaceResourcesSettings.ts`: Skills, subagents, and MCP configuration interface.
- `AgentSkillManagementCoordinator.ts`: State management and notifications for agent skills.

## Localization & Feedback Rules

- All settings copy must use 10-locale `t(...)` keys from `src/i18n/locales/*.json`. Do not reintroduce ad-hoc bilingual helpers such as `featureCopy`.
- `ClaudianPlusSettings.ts` and `sections/` must not call `new Notice(` directly; emit user notifications through `feedbackBus` with `{ scope: 'settings' }`.

## Provider Boundary

- Provider settings are rendered as subpages under `providers:<providerId>`.
- Provider tabs are discovered and rendered via `ProviderWorkspaceRegistry.getSettingsTabRenderer(providerId)` without hardcoding provider UI details into the settings shell.
