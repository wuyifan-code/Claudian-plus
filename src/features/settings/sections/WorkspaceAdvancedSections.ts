import type { App } from 'obsidian';
import { Platform, Setting } from 'obsidian';

import {
  getHiddenProviderCommands,
  normalizeHiddenCommandList,
} from '../../../core/providers/commands/hiddenCommands';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type { ProviderId } from '../../../core/providers/types';
import { t } from '../../../i18n/i18n';
import type { TranslationKey } from '../../../i18n/types';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { renderEnvironmentSettingsSection } from '../../../shared/settings/EnvironmentSettingsSection';
import { formatContextLimit, parseContextLimit, parseEnvironmentVariables } from '../../../utils/env';
import { buildNavMappingText, parseNavMappings } from '../keyboardNavigation';
import type { SettingsSectionContext } from './types';

type ObsidianHotkey = { modifiers: string[]; key: string };
type ObsidianHotkeyManager = {
  customKeys?: Record<string, ObsidianHotkey[] | undefined>;
  defaultKeys?: Record<string, ObsidianHotkey[] | undefined>;
};
type ObsidianHotkeyTab = {
  searchInputEl?: HTMLInputElement;
  searchComponent?: { inputEl?: HTMLInputElement };
  updateHotkeyVisibility?: () => void;
};
type ObsidianSettingsController = {
  activeTab?: ObsidianHotkeyTab;
  open: () => void;
  openTabById: (id: string) => void;
};
type AppWithHotkeyInternals = App & {
  hotkeyManager?: ObsidianHotkeyManager;
  setting?: ObsidianSettingsController;
};

function formatHotkey(hotkey: ObsidianHotkey): string {
  const isMac = Platform.isMacOS;
  const modMap: Record<string, string> = isMac
    ? { Mod: '⌘', Ctrl: '⌃', Alt: '⌥', Shift: '⇧', Meta: '⌘' }
    : { Mod: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Win' };

  const mods = hotkey.modifiers.map((modifier) => modMap[modifier] || modifier);
  const key = hotkey.key.length === 1 ? hotkey.key.toUpperCase() : hotkey.key;

  return isMac ? [...mods, key].join('') : [...mods, key].join('+');
}

function openHotkeySettings(app: App): void {
  const setting = (app as AppWithHotkeyInternals).setting;
  if (!setting) {
    return;
  }

  setting.open();
  setting.openTabById('hotkeys');
  window.setTimeout(() => {
    const tab = setting.activeTab;
    if (!tab) {
      return;
    }

    const searchEl = tab.searchInputEl ?? tab.searchComponent?.inputEl;
    if (!searchEl) {
      return;
    }

    searchEl.value = 'Claudian Plus';
    tab.updateHotkeyVisibility?.();
  }, 100);
}

function getHotkeyForCommand(app: App, commandId: string): string | null {
  const hotkeyManager = (app as AppWithHotkeyInternals).hotkeyManager;
  if (!hotkeyManager) return null;

  const customHotkeys = hotkeyManager.customKeys?.[commandId];
  const defaultHotkeys = hotkeyManager.defaultKeys?.[commandId];
  const hotkeys = customHotkeys && customHotkeys.length > 0 ? customHotkeys : defaultHotkeys;

  if (!hotkeys || hotkeys.length === 0) return null;

  return hotkeys.map(formatHotkey).join(', ');
}

function addHotkeySettingRow(
  containerEl: HTMLElement,
  app: App,
  commandId: string,
  translationPrefix: string,
): void {
  const hotkey = getHotkeyForCommand(app, commandId);
  const item = containerEl.createDiv({ cls: 'claudian-plus-hotkey-item' });
  item.createSpan({
    cls: 'claudian-plus-hotkey-name',
    text: t(`${translationPrefix}.name` as TranslationKey),
  });
  if (hotkey) {
    item.createSpan({ cls: 'claudian-plus-hotkey-badge', text: hotkey });
  }
  item.addEventListener('click', () => openHotkeySettings(app));
}

export function renderProvidersOverviewCategory(
  container: HTMLElement,
  ctx: SettingsSectionContext,
): void {
  const card = ctx.createCard(container, t('settings.category.providers') || 'Providers');

  const defaultProviderSetting = new Setting(card)
    .setName(t('settings.providersOverview.defaultProviderName'))
    .setDesc(t('settings.providersOverview.defaultProviderDesc'))
    .addDropdown((dropdown) => {
      dropdown.addOption('', t('settings.providersOverview.followSelectedModel'));
      const settingsSnapshot = ctx.plugin.settings as unknown as Record<string, unknown>;
      for (const providerId of ProviderRegistry.getEnabledProviderIds(settingsSnapshot)) {
        dropdown.addOption(providerId, ProviderRegistry.getProviderDisplayName(providerId));
      }
      dropdown.setValue(ctx.plugin.settings.defaultChatProviderId || '');
      dropdown.onChange(async (val) => {
        await ctx.plugin.mutateSettings((settings) => {
          settings.defaultChatProviderId = val;
        });
        for (const view of ctx.plugin.getAllViews()) {
          view.refreshModelSelector();
        }
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'providers',
    categoryLabel: 'Providers',
    settingKey: 'default-provider-overview',
    name: t('settings.providersOverview.defaultProviderName'),
    desc: t('settings.providersOverview.defaultProviderDesc'),
    targetEl: defaultProviderSetting.settingEl,
  });

  // Registered providers list with live CLI status pills and jump buttons
  const listCard = ctx.createCard(container, t('settings.providersOverview.configuredProviders'));
  const settingsBag = ctx.plugin.settings as unknown as Record<string, unknown>;
  for (const providerId of ProviderRegistry.getRegisteredProviderIds()) {
    const displayName = ProviderRegistry.getProviderDisplayName(providerId);
    const isEnabled = ProviderRegistry.isEnabled(providerId, settingsBag);
    const row = new Setting(listCard)
      .setName(displayName)
      .setDesc(t('settings.providersOverview.configureDesc', { name: displayName }));

    const statusPill = row.controlEl?.createSpan?.({
      cls: 'claudian-plus-provider-overview-status',
      attr: { 'data-state': 'checking' },
    });
    statusPill?.createSpan?.({ cls: 'claudian-plus-provider-overview-dot' });
    const statusText = statusPill?.createSpan?.({
      text: t('settings.cliInstallation.checking'),
    });

    row.addButton((btn) => {
      btn.setButtonText(t('settings.providersOverview.configureBtn')).onClick(() => {
        ctx.selectCategory(`providers:${providerId}`);
      });
    });

    if (statusPill && statusText) {
      void (async () => {
        try {
          await ProviderWorkspaceRegistry.ensureInitialized(
            ctx.plugin.providerHost,
            providerId,
            'settings-overview-status',
          );
          const resolver = ProviderWorkspaceRegistry.getCliResolver(providerId);
          const resolved = resolver
            ? await resolver.resolveFromSettings(settingsBag)
            : null;
          if (resolved) {
            statusPill.setAttribute?.('data-state', 'found');
            statusPill.setAttribute?.('title', resolved);
            statusText.setText?.(
              isEnabled
                ? t('settings.cliInstallation.enabled')
                : t('settings.cliInstallation.auto'),
            );
          } else {
            statusPill.setAttribute?.('data-state', 'missing');
            statusPill.setAttribute?.('title', t('settings.cliInstallation.notFound'));
            statusText.setText?.(t('settings.cliInstallation.notFound'));
          }
        } catch {
          statusPill.setAttribute?.('data-state', 'missing');
          statusText.setText?.(t('settings.cliInstallation.checkFailed'));
        }
      })();
    }
  }
}

export function renderWorkspaceSettingsCategory(
  container: HTMLElement,
  ctx: SettingsSectionContext,
): void {
  const card = ctx.createCard(container, t('settings.category.workspace') || 'Workspace');

  // Excluded tags
  const tagsSetting = new Setting(card)
    .setName(t('settings.excludedTags.name'))
    .setDesc(t('settings.excludedTags.desc'))
    .addTextArea((text) => {
      text
        .setPlaceholder('System\nprivate\ndraft')
        .setValue(ctx.plugin.settings.excludedTags.join('\n'))
        .onChange((value) => {
          ctx.scheduleDebouncedSave('excludedTags', () =>
            ctx.plugin.mutateSettings((settings) => {
              settings.excludedTags = value
                .split(/\r?\n/)
                .map((entry) => entry.trim().replace(/^#/, ''))
                .filter((entry) => entry.length > 0);
            }),
          );
        });
      text.inputEl.rows = 4;
      text.inputEl.cols = 30;
      text.inputEl.addEventListener('blur', () => {
        ctx.flushPendingDebouncedSaves('excludedTags');
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'workspace',
    categoryLabel: 'Workspace',
    settingKey: 'excluded-tags',
    name: t('settings.excludedTags.name'),
    desc: t('settings.excludedTags.desc'),
    targetEl: tagsSetting.settingEl,
  });

  // Media folder
  const mediaSetting = new Setting(card)
    .setName(t('settings.mediaFolder.name'))
    .setDesc(t('settings.mediaFolder.desc'))
    .addText((text) => {
      text
        .setPlaceholder('Attachments')
        .setValue(ctx.plugin.settings.mediaFolder)
        .onChange((value) => {
          ctx.scheduleDebouncedSave('mediaFolder', () =>
            ctx.plugin.mutateSettings((settings) => {
              settings.mediaFolder = value.trim();
            }),
          );
        });
      text.inputEl.addClass('claudian-plus-settings-media-input');
      text.inputEl.addEventListener('blur', () => {
        ctx.flushPendingDebouncedSaves('mediaFolder');
        void ctx.restartServiceForPromptChange();
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'workspace',
    categoryLabel: 'Workspace',
    settingKey: 'media-folder',
    name: t('settings.mediaFolder.name'),
    desc: t('settings.mediaFolder.desc'),
    targetEl: mediaSetting.settingEl,
  });

  // Shared Environment Section
  const envCard = ctx.createCard(container);
  renderEnvironmentSettingsSection({
    container: envCard,
    plugin: ctx.plugin.providerHost,
    scope: 'shared',
    heading: t('settings.environment'),
    name: t('settings.sharedEnvironment.name'),
    desc: t('settings.sharedEnvironment.desc'),
    placeholder: t('settings.sharedEnvironment.placeholder'),
    renderCustomContextLimits: (target) => ctx.renderCustomContextLimits(target),
  });
}

export function renderAdvancedSettingsCategory(
  container: HTMLElement,
  ctx: SettingsSectionContext,
): void {
  const inputCard = ctx.createCard(container, t('settings.input'));

  const cmdEnterSetting = new Setting(inputCard)
    .setName(t('settings.requireCommandOrControlEnterToSend.name'))
    .setDesc(t('settings.requireCommandOrControlEnterToSend.desc'))
    .addToggle((toggle) => {
      toggle
        .setValue(ctx.plugin.settings.requireCommandOrControlEnterToSend ?? false)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.requireCommandOrControlEnterToSend = value;
          });
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'advanced',
    categoryLabel: 'Advanced',
    settingKey: 'require-cmd-enter',
    name: t('settings.requireCommandOrControlEnterToSend.name'),
    desc: t('settings.requireCommandOrControlEnterToSend.desc'),
    targetEl: cmdEnterSetting.settingEl,
  });

  const navSetting = new Setting(inputCard)
    .setName(t('settings.navMappings.name'))
    .setDesc(t('settings.navMappings.desc'))
    .addTextArea((text) => {
      let lastSavedValue = buildNavMappingText(ctx.plugin.settings.keyboardNavigation);
      let pendingValue = lastSavedValue;

      const commitValue = async (showError: boolean): Promise<void> => {
        if (!showError && pendingValue === lastSavedValue) {
          return;
        }

        const result = parseNavMappings(pendingValue);
        if (!result.settings) {
          if (showError) {
            feedbackBus.emit({
              key: 'settings.navMappings.invalid',
              level: 'error',
              kind: 'info',
              title: `${t('common.error')}: ${result.error}`,
              scope: 'settings',
            });
            pendingValue = lastSavedValue;
            text.setValue(lastSavedValue);
          }
          return;
        }

        await ctx.plugin.mutateSettings((settings) => {
          settings.keyboardNavigation.scrollUpKey = result.settings!.scrollUp;
          settings.keyboardNavigation.scrollDownKey = result.settings!.scrollDown;
          settings.keyboardNavigation.focusInputKey = result.settings!.focusInput;
        });
        lastSavedValue = buildNavMappingText(ctx.plugin.settings.keyboardNavigation);
        pendingValue = lastSavedValue;
        text.setValue(lastSavedValue);
      };

      text
        .setPlaceholder('Map w scrollup\nmap s scrolldown\nmap i focusinput')
        .setValue(pendingValue)
        .onChange((value) => {
          pendingValue = value;
          ctx.scheduleDebouncedSave('navMappings', () => commitValue(false), 500);
        });

      text.inputEl.rows = 3;
      text.inputEl.addEventListener('blur', () => {
        void commitValue(true);
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'advanced',
    categoryLabel: 'Advanced',
    settingKey: 'nav-mappings',
    name: t('settings.navMappings.name'),
    desc: t('settings.navMappings.desc'),
    targetEl: navSetting.settingEl,
  });

  // Hotkeys
  const hotkeyCard = ctx.createCard(container, t('settings.hotkeys'));
  const hotkeyGrid = hotkeyCard.createDiv({ cls: 'claudian-plus-hotkey-grid' });
  const commandPrefix = `${ctx.plugin.manifest.id}:`;
  addHotkeySettingRow(hotkeyGrid, ctx.app, `${commandPrefix}open-view`, 'settings.openChatHotkey');
  addHotkeySettingRow(hotkeyGrid, ctx.app, `${commandPrefix}new-session`, 'settings.newSessionHotkey');
  addHotkeySettingRow(hotkeyGrid, ctx.app, `${commandPrefix}new-tab`, 'settings.newTabHotkey');
  addHotkeySettingRow(hotkeyGrid, ctx.app, `${commandPrefix}close-current-tab`, 'settings.closeTabHotkey');

  // About Card
  const aboutCard = ctx.createCard(container);
  aboutCard.addClass('claudian-plus-about-card');
  aboutCard.createDiv({ cls: 'claudian-plus-about-title', text: 'Claudian Plus' });
  aboutCard.createDiv({ cls: 'claudian-plus-about-version', text: `v${ctx.plugin.manifest.version}` });
  aboutCard.createDiv({
    cls: 'claudian-plus-about-desc',
    text: t('settings.about.desc'),
  });

  const quoteBox = aboutCard.createDiv({ cls: 'claudian-plus-about-quote' });
  quoteBox.setText(t('settings.about.quote'));

  const followSection = aboutCard.createDiv({ cls: 'claudian-plus-about-follow' });
  const followHeader = followSection.createDiv({ cls: 'claudian-plus-about-follow-title' });
  followHeader.setText(t('settings.about.followTitle'));

  const followDesc = followSection.createDiv({ cls: 'claudian-plus-about-follow-desc' });
  followDesc.appendText(t('settings.about.followPrefix'));
  const issueLink = followDesc.createEl('a', {
    text: t('settings.about.issueLink'),
    href: 'https://github.com/wuyifan-code/Claudian-plus/issues',
    cls: 'claudian-plus-about-link',
  });
  issueLink.setAttribute('target', '_blank');
  issueLink.setAttribute('rel', 'noopener noreferrer');
  followDesc.appendText(t('settings.about.followMiddle'));
  const wxLink = followDesc.createEl('a', {
    text: '「递归识海」',
    href: 'https://mp.weixin.qq.com/s/m2AVQl2PdXERGmIrx4jiuA',
    cls: 'claudian-plus-about-link',
  });
  wxLink.setAttribute('target', '_blank');
  wxLink.setAttribute('rel', 'noopener noreferrer');
  followDesc.appendText(t('settings.about.followSuffix'));

  const btnRow = aboutCard.createDiv({
    cls: 'claudian-plus-sp-modal-buttons',
    attr: { style: 'margin-top: 18px; justify-content: center;' },
  });
  const repoBtn = btnRow.createEl('button', {
    text: t('settings.about.repoBtn'),
  });
  repoBtn.addEventListener('click', () => {
    window.open('https://github.com/wuyifan-code/Claudian-plus', '_blank');
  });

  const wxBtn = btnRow.createEl('button', {
    cls: 'mod-cta',
    text: t('settings.about.wechatBtn'),
  });
  wxBtn.addEventListener('click', () => {
    window.open('https://mp.weixin.qq.com/s/m2AVQl2PdXERGmIrx4jiuA', '_blank');
  });
}

export function renderHiddenProviderCommandSetting(
  container: HTMLElement,
  providerId: ProviderId,
  copy: { name: string; desc: string; placeholder: string },
  ctx: SettingsSectionContext,
): void {
  new Setting(container)
    .setName(copy.name)
    .setDesc(copy.desc)
    .addTextArea((text) => {
      const debounceKey = `hiddenProviderCommands:${providerId}`;
      text
        .setPlaceholder(copy.placeholder)
        .setValue(getHiddenProviderCommands(ctx.plugin.settings, providerId).join('\n'))
        .onChange((value) => {
          ctx.scheduleDebouncedSave(debounceKey, async () => {
            await ctx.plugin.mutateSettings((settings) => {
              settings.hiddenProviderCommands = {
                ...settings.hiddenProviderCommands,
                [providerId]: normalizeHiddenCommandList(value.split(/\r?\n/)),
              };
            });
            ctx.plugin.getView()?.updateHiddenProviderCommands();
          });
        });
      text.inputEl.rows = 4;
      text.inputEl.cols = 30;
      text.inputEl.addEventListener('blur', () => {
        ctx.flushPendingDebouncedSaves(debounceKey);
      });
    });
}

export function renderCustomContextLimits(
  container: HTMLElement,
  ctx: SettingsSectionContext,
  providerId?: ProviderId,
): void {
  container.empty();

  const uniqueModelIds = new Set<string>();
  const providerIds = providerId ? [providerId] : ProviderRegistry.getRegisteredProviderIds();

  for (const targetProviderId of providerIds) {
    const envVars = parseEnvironmentVariables(
      ctx.plugin.getActiveEnvironmentVariables(targetProviderId),
    );
    for (const modelId of ProviderRegistry.getChatUIConfig(targetProviderId).getCustomModelIds(envVars)) {
      uniqueModelIds.add(modelId);
    }
  }

  if (uniqueModelIds.size === 0) {
    return;
  }

  const headerEl = container.createDiv({ cls: 'claudian-plus-context-limits-header' });
  headerEl.createSpan({
    text: t('settings.customModelOverrides.name'),
    cls: 'claudian-plus-context-limits-label',
  });

  const descEl = container.createDiv({ cls: 'claudian-plus-context-limits-desc' });
  descEl.setText(t('settings.customModelOverrides.desc'));

  const listEl = container.createDiv({ cls: 'claudian-plus-context-limits-list' });

  for (const modelId of uniqueModelIds) {
    const currentValue = ctx.plugin.settings.customContextLimits?.[modelId];
    const currentAlias = ctx.plugin.settings.customModelAliases?.[modelId] ?? '';

    const itemEl = listEl.createDiv({ cls: 'claudian-plus-context-limits-item' });
    const nameEl = itemEl.createDiv({ cls: 'claudian-plus-context-limits-model' });
    nameEl.setText(modelId);

    const inputWrapper = itemEl.createDiv({ cls: 'claudian-plus-context-limits-input-wrapper' });
    const aliasInputEl = inputWrapper.createEl('input', {
      type: 'text',
      placeholder: t('settings.customModelAliases.placeholder'),
      cls: 'claudian-plus-context-alias-input',
      value: currentAlias,
    });
    aliasInputEl.setAttribute('aria-label', `Alias for ${modelId}`);
    aliasInputEl.title = 'Custom label shown in the model selector. Leave empty to use the default.';

    const inputEl = inputWrapper.createEl('input', {
      type: 'text',
      placeholder: '200k',
      cls: 'claudian-plus-context-limits-input',
      value: currentValue ? formatContextLimit(currentValue) : '',
    });
    inputEl.setAttribute('aria-label', `Context window for ${modelId}`);

    const validationEl = inputWrapper.createDiv({
      cls: 'claudian-plus-context-limit-validation claudian-plus-hidden',
    });

    const saveAlias = async (): Promise<void> => {
      const existing = ctx.plugin.settings.customModelAliases[modelId] ?? '';
      const trimmed = aliasInputEl.value.trim();
      if (trimmed === existing) {
        aliasInputEl.value = existing;
        return;
      }

      await ctx.plugin.mutateSettings((settings) => {
        settings.customModelAliases ??= {};
        if (trimmed) {
          settings.customModelAliases[modelId] = trimmed;
        } else {
          delete settings.customModelAliases[modelId];
        }
      });
      for (const view of ctx.plugin.getAllViews()) {
        view.refreshModelSelector();
      }
    };

    const saveContextLimit = async (): Promise<void> => {
      const trimmed = inputEl.value.trim();

      if (!trimmed) {
        validationEl.toggleClass('claudian-plus-hidden', true);
        inputEl.classList.remove('claudian-plus-input-error');
      } else {
        const parsed = parseContextLimit(trimmed);
        if (parsed === null) {
          validationEl.setText(t('settings.customContextLimits.invalid'));
          validationEl.toggleClass('claudian-plus-hidden', false);
          inputEl.classList.add('claudian-plus-input-error');
          return;
        }

        validationEl.toggleClass('claudian-plus-hidden', true);
        inputEl.classList.remove('claudian-plus-input-error');
      }
      await ctx.plugin.mutateSettings((settings) => {
        settings.customContextLimits ??= {};
        if (!trimmed) {
          delete settings.customContextLimits[modelId];
        } else {
          settings.customContextLimits[modelId] = parseContextLimit(trimmed)!;
        }
      });
    };

    const contextLimitKey = `customContextLimit:${modelId}`;
    inputEl.addEventListener('input', () => {
      ctx.scheduleDebouncedSave(contextLimitKey, saveContextLimit);
    });
    inputEl.addEventListener('blur', () => {
      ctx.flushPendingDebouncedSaves(contextLimitKey);
    });
    aliasInputEl.addEventListener('blur', () => {
      void saveAlias();
    });
    aliasInputEl.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        aliasInputEl.blur();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        aliasInputEl.value = ctx.plugin.settings.customModelAliases?.[modelId] ?? '';
        aliasInputEl.blur();
      }
    });
  }
}
