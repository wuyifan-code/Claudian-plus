# Settings Feature

`src/features/settings/` owns the settings tab interface for Claudian Plus.

## Architecture

- `ClaudianPlusSettings.ts`: The main `PluginSettingTab` implementation using a top-bar segmented navigation shell and content pane.
- `settingsTree.ts`: Pure category tree model defining top-level categories (`general`, `appearance`, `memory`, `providers`, `agents-skills`, `workspace`, `advanced`) and dynamically nesting enabled providers as subpages.
- `settingsSearch.ts`: In-memory substring search indexing setting names and descriptions for quick navigation and jump-and-highlight.
- `MindSettingsTab.ts`: Dedicated Mind / consciousness configuration tab helper.
- `keyboardNavigation.ts`: Keyboard navigation helper for the settings tab strip and category tree.
- `WorkspaceResourcesSettings.ts`: Skills, subagents, and MCP configuration interface.
- `AgentSkillManagementCoordinator.ts`: State management and notifications for agent skills.

## Provider Boundary

- Provider settings are rendered as subpages under `providers:<providerId>`.
- Provider tabs are discovered and rendered via `ProviderWorkspaceRegistry.getSettingsTabRenderer(providerId)` without hardcoding provider UI details into the settings shell.
