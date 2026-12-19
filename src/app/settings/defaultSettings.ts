import { DEFAULT_CONSTITUTION_FOLDER } from '../../core/constitution';
import { DEFAULT_GLOBAL_MEMORY_MAX_LINES } from '../../core/memory';
import { getDefaultHiddenProviderCommands } from '../../core/providers/commands/hiddenCommands';
import { DEFAULT_REASONING_VALUE } from '../../core/providers/reasoning';
import { type ClaudianPlusSettings } from '../../core/types/settings';
import { getBuiltInProviderDefaultConfigs } from '../../providers/defaultProviderConfigs';

export const ENHANCED_DEFAULT_CODEX_MODEL = 'gpt-5.6-sol';

function getEnhancedProviderDefaultConfigs(): ClaudianPlusSettings['providerConfigs'] {
  const providerConfigs = getBuiltInProviderDefaultConfigs();
  providerConfigs.codex = {
    ...providerConfigs.codex,
    enabled: true,
  };
  return providerConfigs;
}

export const DEFAULT_CLAUDIAN_PLUS_SETTINGS: ClaudianPlusSettings = {
  userName: '',

  // A fresh install must not grant an agent approval-free access to the whole
  // machine. Users can still opt into full access explicitly from the toolbar.
  permissionMode: 'normal',

  // A fresh install starts inside the vault; `full` is still an explicit choice.
  sandboxMode: 'workspace',

  model: ENHANCED_DEFAULT_CODEX_MODEL,
  thinkingBudget: 'off',
  effortLevel: DEFAULT_REASONING_VALUE,
  serviceTier: 'default',
  enableAutoTitleGeneration: true,
  titleGenerationModel: '',

  excludedTags: [],
  mediaFolder: '',
  systemPrompt: '',
  persistentExternalContextPaths: [],

  sharedEnvironmentVariables: '',
  envSnippets: [],
  customContextLimits: {},
  customModelAliases: {},

  keyboardNavigation: {
    scrollUpKey: 'w',
    scrollDownKey: 's',
    focusInputKey: 'i',
  },
  requireCommandOrControlEnterToSend: false,

  enableLivePreviewComposer: true,

  locale: 'en',

  providerConfigs: getEnhancedProviderDefaultConfigs(),

  defaultChatProviderId: '',
  settingsProvider: 'codex',
  savedProviderModel: {
    codex: ENHANCED_DEFAULT_CODEX_MODEL,
  },
  savedProviderEffort: {},
  savedProviderServiceTier: {},
  savedProviderThinkingBudget: {},
  savedProviderPermissionMode: {},
  pendingProviderSessionInvalidations: {},

  lastCustomModel: '',

  maxTabs: 3,
  messagesPaddingLeft: 0,
  messagesPaddingRight: 0,
  enableAutoScroll: true,
  outlineSide: 'left',
  dualColumnEnabled: true,
  deferMathRenderingDuringStreaming: true,
  streamingPlainTextFastPath: true,
  expandFileEditsByDefault: false,
  chatViewPlacement: 'right-sidebar',
  chatHomeView: 'chat',
  settingsLastCategory: 'general',

  hiddenProviderCommands: getDefaultHiddenProviderCommands(),

  blobFollowPointer: true,

  // Let the model answer with an interactive UI when the question benefits from one.
  generativeUiEnabled: true,

  // Writing model-authored markdown into a note always requires confirmation.
  uiInsertToNoteEnabled: false,

  // Global memory (~/.claudian-plus/MEMORY.md)
  memoryEnabled: true,
  memoryMaxLines: DEFAULT_GLOBAL_MEMORY_MAX_LINES,

  // Vault-native three-file constitution (Agent/SOUL.md, RULES.md, MEMORY.md)
  constitutionEnabled: true,
  constitutionFolder: DEFAULT_CONSTITUTION_FOLDER,

  // Fresh installs default to `economy` (zero automatic background model calls).
  // Missing fields on existing installs still resolve to `standard` via
  // `resolveAuxiliarySavingMode`, so upgrades never alter prior behavior.
  auxiliarySavingMode: 'economy',
  backgroundRequestDailyLimit: null,

  // Ambient context follows the memory opt-in surface but stays on by default:
  // it only reflects what the user is already viewing in the active pane.
  ambientContextEnabled: true,
  ambientMaxContentChars: 32_000,
  ambientMaxOutlineEntries: 50,
  ambientMaxLinks: 25,
  ambientFileModes: {},
};
