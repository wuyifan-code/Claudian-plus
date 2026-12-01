import type { Plugin } from 'obsidian';
import { Setting } from 'obsidian';

import type { AuxiliaryRequestGate } from '../../../core/auxiliary/AuxiliaryRequestPolicy';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { ProviderSettingsCoordinator } from '../../../core/providers/ProviderSettingsCoordinator';
import {
  clearAllApprovedActionRules,
  getApprovedActionRules,
  removeApprovedActionRule,
} from '../../../core/security/ApprovalManager';
import { VaultFileAdapter } from '../../../core/storage/VaultFileAdapter';
import { getAvailableLocales, getLocaleDisplayName, setLocale, t } from '../../../i18n/i18n';
import type { Locale } from '../../../i18n/types';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { CHAT_FONT_SIZE_OPTIONS, normalizeChatFontSize } from '../../chat/ui/chatFontSize';
import type { SettingsSectionContext } from './types';

export function renderGeneralSettingsCategory(
  container: HTMLElement,
  ctx: SettingsSectionContext,
): void {
  const card = ctx.createCard(container, t('settings.category.general') || 'General');

  // Language
  const langSetting = new Setting(card)
    .setName(t('settings.language.name'))
    .setDesc(t('settings.language.desc'))
    .addDropdown((dropdown) => {
      const locales = getAvailableLocales();
      for (const locale of locales) {
        dropdown.addOption(locale, getLocaleDisplayName(locale));
      }
      dropdown
        .setValue(ctx.plugin.settings.locale)
        .onChange(async (value) => {
          const locale = value as Locale;
          if (!setLocale(locale)) {
            dropdown.setValue(ctx.plugin.settings.locale);
            return;
          }
          await ctx.plugin.mutateSettings((settings) => {
            settings.locale = locale;
          });
          ctx.refreshTabDisplay();
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'language',
    name: t('settings.language.name'),
    desc: t('settings.language.desc'),
    targetEl: langSetting.settingEl,
  });

  // Chat font size (plugin-owned; the host setting only scales editor text)
  const fontSetting = new Setting(card)
    .setName(t('settings.chatFontSize.name'))
    .setDesc(t('settings.chatFontSize.desc'))
    .addDropdown((dropdown) => {
      dropdown.addOption('0', t('settings.chatFontSize.follow'));
      for (const size of CHAT_FONT_SIZE_OPTIONS.filter((value) => value > 0)) {
        dropdown.addOption(String(size), `${size} px`);
      }
      dropdown
        .setValue(String(normalizeChatFontSize(ctx.plugin.settings.chatFontSize)))
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.chatFontSize = normalizeChatFontSize(value);
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshChatFontSize?.();
          }
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'chatFontSize',
    name: t('settings.chatFontSize.name'),
    desc: t('settings.chatFontSize.desc'),
    targetEl: fontSetting.settingEl,
  });

  // User Name
  const nameSetting = new Setting(card)
    .setName(t('settings.userName.name'))
    .setDesc(t('settings.userName.desc'))
    .addText((text) => {
      text
        .setPlaceholder(t('settings.userName.name'))
        .setValue(ctx.plugin.settings.userName)
        .onChange((value) => {
          ctx.scheduleDebouncedSave('userName', () =>
            ctx.plugin.mutateSettings((settings) => {
              settings.userName = value;
            }),
          );
        });
      text.inputEl.addEventListener('blur', () => {
        ctx.flushPendingDebouncedSaves('userName');
        void ctx.restartServiceForPromptChange();
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'user-name',
    name: t('settings.userName.name'),
    desc: t('settings.userName.desc'),
    targetEl: nameSetting.settingEl,
  });

  // Default Chat Provider
  const providerSetting = new Setting(card)
    .setName(t('settings.defaultChatProvider.name'))
    .setDesc(t('settings.defaultChatProvider.desc'))
    .addDropdown((dropdown) => {
      dropdown.addOption('', t('settings.defaultChatProvider.followModel'));
      const settingsSnapshot = ctx.plugin.settings as unknown as Record<string, unknown>;
      for (const providerId of ProviderRegistry.getEnabledProviderIds(settingsSnapshot)) {
        dropdown.addOption(providerId, ProviderRegistry.getProviderDisplayName(providerId));
      }
      dropdown
        .setValue(ctx.plugin.settings.defaultChatProviderId || '')
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.defaultChatProviderId = value;
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshModelSelector();
          }
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'default-chat-provider',
    name: t('settings.defaultChatProvider.name'),
    desc: t('settings.defaultChatProvider.desc'),
    targetEl: providerSetting.settingEl,
  });

  // System Prompt
  const promptSetting = new Setting(card)
    .setName(t('settings.systemPrompt.name'))
    .setDesc(t('settings.systemPrompt.desc'))
    .addTextArea((text) => {
      text
        .setPlaceholder(t('settings.systemPrompt.name'))
        .setValue(ctx.plugin.settings.systemPrompt)
        .onChange((value) => {
          ctx.scheduleDebouncedSave('systemPrompt', () =>
            ctx.plugin.mutateSettings((settings) => {
              settings.systemPrompt = value;
            }),
          );
        });
      text.inputEl.rows = 5;
      text.inputEl.cols = 45;
      text.inputEl.addEventListener('blur', () => {
        ctx.flushPendingDebouncedSaves('systemPrompt');
        void ctx.restartServiceForPromptChange();
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'system-prompt',
    name: t('settings.systemPrompt.name'),
    desc: t('settings.systemPrompt.desc'),
    targetEl: promptSetting.settingEl,
  });

  // Auto Title Generation
  const titleCard = ctx.createCard(container, t('settings.conversations'));
  let titleModelContainer: HTMLElement | null = null;
  const renderTitleModelSetting = (): void => {
    if (!titleModelContainer) return;
    titleModelContainer.empty();
    ctx.setRefreshTitleModelOptions(null);

    if (!ctx.plugin.settings.enableAutoTitleGeneration) {
      return;
    }

    const titleModelSetting = new Setting(titleModelContainer)
      .setName(t('settings.titleModel.name'))
      .setDesc(t('settings.titleModel.desc'))
      .addDropdown((dropdown) => {
        const refreshOptions = (): void => {
          dropdown.selectEl.replaceChildren();
          dropdown.addOption('', t('settings.titleModel.auto'));

          const settingsBag = ctx.plugin.settings as unknown as Record<string, unknown>;
          for (const model of ProviderRegistry.getTitleGenerationModelOptions(settingsBag)) {
            dropdown.addOption(model.value, model.label);
          }
          dropdown.setValue(ctx.plugin.settings.titleGenerationModel || '');
        };

        ctx.setRefreshTitleModelOptions(refreshOptions);
        refreshOptions();
        dropdown.onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            ProviderSettingsCoordinator.applyTitleGenerationModelSelection(settings, value);
          });
        });
      });
    ctx.registerSearchEntry({
      categoryId: 'general',
      categoryLabel: 'General',
      settingKey: 'title-model',
      name: t('settings.titleModel.name'),
      desc: t('settings.titleModel.desc'),
      targetEl: titleModelSetting.settingEl,
    });
  };

  const autoTitleSetting = new Setting(titleCard)
    .setName(t('settings.autoTitle.name'))
    .setDesc(t('settings.autoTitle.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.enableAutoTitleGeneration)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.enableAutoTitleGeneration = value;
          });
          renderTitleModelSetting();
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'auto-title',
    name: t('settings.autoTitle.name'),
    desc: t('settings.autoTitle.desc'),
    targetEl: autoTitleSetting.settingEl,
  });

  titleModelContainer = titleCard.createDiv();
  renderTitleModelSetting();

  // Saving mode and background request budget
  const savingModeSetting = new Setting(titleCard)
    .setName(t('settings.savingMode.name'))
    .setDesc(t('settings.savingMode.desc'))
    .addDropdown((dropdown) => {
      dropdown
        .addOption('standard', t('settings.savingMode.standard'))
        .addOption('economy', t('settings.savingMode.economy'))
        .setValue(ctx.plugin.settings.auxiliarySavingMode ?? 'standard')
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.auxiliarySavingMode = value === 'economy' ? 'economy' : 'standard';
          });
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'saving-mode',
    name: t('settings.savingMode.name'),
    desc: t('settings.savingMode.desc'),
    targetEl: savingModeSetting.settingEl,
  });

  const dailyLimitOptions = ['', '20', '50', '100', '200'];
  const dailyLimitSetting = new Setting(titleCard)
    .setName(t('settings.backgroundRequestDailyLimit.name'))
    .setDesc(t('settings.backgroundRequestDailyLimit.desc'))
    .addDropdown((dropdown) => {
      for (const option of dailyLimitOptions) {
        dropdown.addOption(
          option,
          option === ''
            ? t('settings.backgroundRequestDailyLimit.unlimited')
            : t('settings.backgroundRequestDailyLimit.perDay', { count: option }),
        );
      }
      const currentLimit = ctx.plugin.settings.backgroundRequestDailyLimit;
      dropdown.setValue(currentLimit ? String(currentLimit) : '');
      dropdown.onChange(async (value) => {
        await ctx.plugin.mutateSettings((settings) => {
          settings.backgroundRequestDailyLimit = value === ''
            ? null
            : Math.max(1, Number.parseInt(value, 10) || 0) || null;
        });
      });
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'background-request-daily-limit',
    name: t('settings.backgroundRequestDailyLimit.name'),
    desc: t('settings.backgroundRequestDailyLimit.desc'),
    targetEl: dailyLimitSetting.settingEl,
  });

  const requestsToday = (ctx.plugin as Plugin & {
    getAuxiliaryRequestGate?: () => AuxiliaryRequestGate;
  }).getAuxiliaryRequestGate?.().getIssuedToday() ?? 0;
  const requestsTodaySetting = new Setting(titleCard)
    .setName(t('settings.backgroundRequestsToday.name'))
    .setDesc(t('settings.backgroundRequestsToday.desc'))
    .addText((text) => {
      text.setValue(String(requestsToday));
      text.inputEl.disabled = true;
    });
  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'background-requests-today',
    name: t('settings.backgroundRequestsToday.name'),
    desc: t('settings.backgroundRequestsToday.desc'),
    targetEl: requestsTodaySetting.settingEl,
  });

  renderSecuritySection(container, ctx);
}

function renderSecuritySection(container: HTMLElement, ctx: SettingsSectionContext): void {
  const card = ctx.createCard(container, t('settings.security.title') || 'Security & Permissions');
  card.addClass('claudian-plus-security-card');

  const noticeEl = card.createDiv({ cls: 'claudian-plus-security-notice' });
  noticeEl.createEl('strong', { text: t('settings.security.notice.title') || 'Security Protocols & Sandbox Boundary' });
  noticeEl.createSpan({
    text: t('settings.security.notice.desc')
      || 'Agent tool actions execute with your local user environment privileges. Keep Normal / Safe Mode enabled when opening untrusted vaults, scripts, or unverified prompts.',
  });

  const permissionModeSetting = new Setting(card)
    .setName(t('settings.security.permissionMode.name') || 'Default Permission Mode')
    .setDesc(t('settings.security.permissionMode.desc') || 'Controls whether tool calls (modifying files, running bash commands) require confirmation.')
    .addDropdown((dropdown) => {
      dropdown.addOption('normal', t('settings.security.permissionMode.normal') || 'Normal / Safe Mode (Prompt for confirmation)');
      dropdown.addOption('yolo', t('settings.security.permissionMode.yolo') || 'YOLO Mode (Auto-approve without confirmation)');
      dropdown.setValue(ctx.plugin.settings.permissionMode || 'normal');
      dropdown.onChange(async (value) => {
        await ctx.plugin.mutateSettings((settings) => {
          settings.permissionMode = value as 'normal' | 'yolo';
        });
        for (const view of ctx.plugin.getAllViews()) {
          view.refreshPermissionToggle?.();
        }
      });
    });

  ctx.registerSearchEntry({
    categoryId: 'general',
    categoryLabel: 'General',
    settingKey: 'permission-mode',
    name: t('settings.security.permissionMode.name') || 'Default Permission Mode',
    desc: t('settings.security.permissionMode.desc') || 'Controls whether tool calls require confirmation',
    targetEl: permissionModeSetting.settingEl,
  });

  new Setting(card)
    .setName(t('settings.security.approvedActions.title') || 'Approved Permissions')
    .setDesc(t('settings.security.approvedActions.desc') || 'Actions and tools that have been permanently approved (via "Always Allow"). These will not require prompt confirmation during sessions.')
    .setHeading();

  const listContainerEl = card.createDiv({ cls: 'claudian-approved-container' });
  listContainerEl.setText(t('common.loading') || 'Loading…');

  const refreshApprovedActionsList = async (): Promise<void> => {
    try {
      const adapter = new VaultFileAdapter(ctx.app);
      const allowRules = await getApprovedActionRules(adapter);

      listContainerEl.empty();

      if (allowRules.length === 0) {
        const emptyEl = listContainerEl.createDiv({ cls: 'claudian-approved-empty' });
        emptyEl.setText(
          t('settings.security.approvedActions.empty')
            || 'No approved actions yet. When you click "Always Allow" in an approval dialog, rules will appear here.'
        );
      } else {
        const listEl = listContainerEl.createDiv({ cls: 'claudian-approved-list' });

        for (const rule of allowRules) {
          const itemEl = listEl.createDiv({ cls: 'claudian-approved-item' });
          const infoEl = itemEl.createDiv({ cls: 'claudian-approved-item-info' });

          const headerEl = infoEl.createDiv({ cls: 'claudian-approved-item-header' });
          const toolEl = headerEl.createSpan({ cls: 'claudian-approved-item-tool' });
          toolEl.setText(rule.toolName);

          const patternEl = infoEl.createDiv({ cls: 'claudian-approved-item-pattern' });
          patternEl.setText(rule.pattern);

          const removeBtn = itemEl.createEl('button', {
            cls: 'claudian-approved-remove-btn',
            text: t('settings.security.approvedActions.remove') || 'Remove',
          });
          removeBtn.addEventListener('click', () => {
            void (async () => {
              await removeApprovedActionRule(adapter, rule.raw);
              feedbackBus.info(
                'settings.approvedActions.removed',
                t('settings.security.approvedActions.removed', { rule: rule.raw }),
                { scope: 'settings' },
              );
              await refreshApprovedActionsList();
            })();
          });
        }

        new Setting(listContainerEl)
          .setName(t('settings.security.approvedActions.clearAll') || 'Clear All')
          .setDesc(t('settings.security.approvedActions.clearAllConfirm') || 'Remove all permanently approved permissions')
          .addButton((button) =>
            button
              .setButtonText(t('settings.security.approvedActions.clearAll') || 'Clear All')
              .setWarning()
              .onClick(async () => {
                await clearAllApprovedActionRules(adapter);
                feedbackBus.info(
                  'settings.approvedActions.cleared',
                  t('settings.security.approvedActions.clearedAll'),
                  { scope: 'settings' },
                );
                await refreshApprovedActionsList();
              })
          );
      }
    } catch {
      listContainerEl.empty();
      const emptyEl = listContainerEl.createDiv({ cls: 'claudian-approved-empty' });
      emptyEl.setText(
        t('settings.security.approvedActions.empty')
          || 'No approved actions yet. When you click "Always Allow" in an approval dialog, rules will appear here.'
      );
    }
  };

  void refreshApprovedActionsList();
}
