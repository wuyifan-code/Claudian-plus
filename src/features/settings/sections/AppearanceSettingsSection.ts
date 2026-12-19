import { Setting } from 'obsidian';

import type { ChatViewPlacement } from '../../../core/types/settings';
import { t } from '../../../i18n/i18n';
import type { SettingsSectionContext } from './types';

export function renderAppearanceSettingsCategory(
  container: HTMLElement,
  ctx: SettingsSectionContext,
): void {
  const card = ctx.createCard(container, t('settings.category.appearance') || 'Appearance');

  // Max Tabs
  const maxTabsSetting = new Setting(card)
    .setName(t('settings.maxTabs.name'))
    .setDesc(t('settings.maxTabs.desc'));

  const maxTabsWarningEl = card.createDiv({
    cls: 'claudian-plus-max-tabs-warning claudian-plus-setting-validation claudian-plus-setting-validation-warning claudian-plus-hidden',
  });
  maxTabsWarningEl.setText(t('settings.maxTabs.warning'));

  const updateMaxTabsWarning = (value: number): void => {
    maxTabsWarningEl.toggleClass('claudian-plus-hidden', value <= 5);
  };

  maxTabsSetting.addSlider((slider) => {
    slider
      .setLimits(3, 10, 1)
      .setValue(ctx.plugin.settings.maxTabs ?? 3)
      .setDynamicTooltip()
      .onChange((value) => {
        updateMaxTabsWarning(value);
        ctx.scheduleDebouncedSave('maxTabs', async () => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.maxTabs = value;
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshTabControls();
          }
        });
      });
    updateMaxTabsWarning(ctx.plugin.settings.maxTabs ?? 3);
  });

  const sliderScale = maxTabsSetting.controlEl.createDiv({ cls: 'claudian-plus-max-tabs-scale' });
  sliderScale.createSpan({ text: '3' });
  sliderScale.createSpan({ text: '10' });

  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'max-tabs',
    name: t('settings.maxTabs.name'),
    desc: t('settings.maxTabs.desc'),
    targetEl: maxTabsSetting.settingEl,
  });

  // Transcript padding — independent left and right insets.
  const renderPaddingSetting = (
    settingKey: 'messagesPaddingLeft' | 'messagesPaddingRight',
    searchKey: string,
  ): void => {
    const setting = new Setting(card)
      .setName(t(`settings.${settingKey}.name`))
      .setDesc(t(`settings.${settingKey}.desc`))
      .addSlider((slider) => {
        slider
          .setLimits(0, 80, 4)
          .setValue(ctx.plugin.settings[settingKey] ?? 0)
          .setDynamicTooltip()
          .onChange((value) => {
            ctx.scheduleDebouncedSave(settingKey, async () => {
              await ctx.plugin.mutateSettings((settings) => {
                settings[settingKey] = value;
              });
              for (const view of ctx.plugin.getAllViews()) {
                view.applyConversationPadding();
              }
            });
          });
      });

    ctx.registerSearchEntry({
      categoryId: 'appearance',
      categoryLabel: 'Appearance',
      settingKey: searchKey,
      name: t(`settings.${settingKey}.name`),
      desc: t(`settings.${settingKey}.desc`),
      targetEl: setting.settingEl,
    });
  };

  renderPaddingSetting('messagesPaddingLeft', 'messages-padding-left');
  renderPaddingSetting('messagesPaddingRight', 'messages-padding-right');

  // Chat View Placement
  const placementSetting = new Setting(card)
    .setName(t('settings.chatViewPlacement.name'))
    .setDesc(t('settings.chatViewPlacement.desc'))
    .addDropdown((dropdown) => {
      dropdown
        .addOption('right-sidebar', t('settings.chatViewPlacement.rightSidebar'))
        .addOption('left-sidebar', t('settings.chatViewPlacement.leftSidebar'))
        .addOption('main-tab', t('settings.chatViewPlacement.mainTab'))
        .setValue(ctx.plugin.settings.chatViewPlacement)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.chatViewPlacement = value as ChatViewPlacement;
          });
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'chat-view-placement',
    name: t('settings.chatViewPlacement.name'),
    desc: t('settings.chatViewPlacement.desc'),
    targetEl: placementSetting.settingEl,
  });

  // Outline Side
  const outlineSetting = new Setting(card)
    .setName(t('settings.outlineSide.name'))
    .setDesc(t('settings.outlineSide.desc'))
    .addDropdown((dropdown) => {
      dropdown
        .addOption('left', t('settings.outlineSide.left'))
        .addOption('right', t('settings.outlineSide.right'))
        .setValue(ctx.plugin.settings.outlineSide ?? 'left')
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.outlineSide = value as 'left' | 'right';
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshOutlineSide?.();
          }
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'outline-side',
    name: t('settings.outlineSide.name'),
    desc: t('settings.outlineSide.desc'),
    targetEl: outlineSetting.settingEl,
  });

  // Dual-column layout
  const dualColumnSetting = new Setting(card)
    .setName(t('settings.dualColumn.name'))
    .setDesc(t('settings.dualColumn.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.dualColumnEnabled !== false)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.dualColumnEnabled = value;
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshDualColumnLayout?.();
          }
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'dual-column',
    name: t('settings.dualColumn.name'),
    desc: t('settings.dualColumn.desc'),
    targetEl: dualColumnSetting.settingEl,
  });

  // Welcome Animation
  const animSetting = new Setting(card)
    .setName(t('settings.welcomeAnimation.name'))
    .setDesc(t('settings.welcomeAnimation.desc'))
    .addDropdown((dropdown) => {
      dropdown
        .addOption('full', t('settings.welcomeAnimation.full'))
        .addOption('lite', t('settings.welcomeAnimation.lite'))
        .addOption('off', t('settings.welcomeAnimation.off'))
        .setValue(ctx.plugin.settings.welcomeAnimationMode ?? 'full')
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.welcomeAnimationMode = value as 'full' | 'lite' | 'off';
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshWelcomeAnimation?.();
          }
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'welcome-animation',
    name: t('settings.welcomeAnimation.name'),
    desc: t('settings.welcomeAnimation.desc'),
    targetEl: animSetting.settingEl,
  });

  // Blob Follow Pointer
  const blobSetting = new Setting(card)
    .setName(t('settings.blobFollow.name'))
    .setDesc(t('settings.blobFollow.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.blobFollowPointer ?? true)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.blobFollowPointer = value;
          });
          for (const view of ctx.plugin.getAllViews()) {
            view.refreshWelcomeAnimation?.();
          }
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'blob-follow',
    name: t('settings.blobFollow.name'),
    desc: t('settings.blobFollow.desc'),
    targetEl: blobSetting.settingEl,
  });

  // Auto Scroll & Markdown options
  const autoScrollSetting = new Setting(card)
    .setName(t('settings.enableAutoScroll.name'))
    .setDesc(t('settings.enableAutoScroll.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.enableAutoScroll ?? true)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.enableAutoScroll = value;
          });
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'auto-scroll',
    name: t('settings.enableAutoScroll.name'),
    desc: t('settings.enableAutoScroll.desc'),
    targetEl: autoScrollSetting.settingEl,
  });

  const mathSetting = new Setting(card)
    .setName(t('settings.deferMathRenderingDuringStreaming.name'))
    .setDesc(t('settings.deferMathRenderingDuringStreaming.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.deferMathRenderingDuringStreaming ?? true)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.deferMathRenderingDuringStreaming = value;
          });
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'defer-math',
    name: t('settings.deferMathRenderingDuringStreaming.name'),
    desc: t('settings.deferMathRenderingDuringStreaming.desc'),
    targetEl: mathSetting.settingEl,
  });

  const plainStreamSetting = new Setting(card)
    .setName(t('settings.streamingPlainTextFastPath.name'))
    .setDesc(t('settings.streamingPlainTextFastPath.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.streamingPlainTextFastPath ?? true)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.streamingPlainTextFastPath = value;
          });
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'plain-stream',
    name: t('settings.streamingPlainTextFastPath.name'),
    desc: t('settings.streamingPlainTextFastPath.desc'),
    targetEl: plainStreamSetting.settingEl,
  });

  const generativeUiSetting = new Setting(card)
    .setName(t('settings.generativeUi.name'))
    .setDesc(t('settings.generativeUi.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.generativeUiEnabled !== false)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.generativeUiEnabled = value;
          });
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'generative-ui',
    name: t('settings.generativeUi.name'),
    desc: t('settings.generativeUi.desc'),
    targetEl: generativeUiSetting.settingEl,
  });

  const insertToNoteSetting = new Setting(card)
    .setName(t('settings.uiInsertToNote.name'))
    .setDesc(t('settings.uiInsertToNote.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.uiInsertToNoteEnabled === true)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.uiInsertToNoteEnabled = value;
          });
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'insert-to-note',
    name: t('settings.uiInsertToNote.name'),
    desc: t('settings.uiInsertToNote.desc'),
    targetEl: insertToNoteSetting.settingEl,
  });

  const editSetting = new Setting(card)
    .setName(t('settings.expandFileEditsByDefault.name'))
    .setDesc(t('settings.expandFileEditsByDefault.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.expandFileEditsByDefault ?? false)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.expandFileEditsByDefault = value;
          });
        })
    );
  ctx.registerSearchEntry({
    categoryId: 'appearance',
    categoryLabel: 'Appearance',
    settingKey: 'expand-edits',
    name: t('settings.expandFileEditsByDefault.name'),
    desc: t('settings.expandFileEditsByDefault.desc'),
    targetEl: editSetting.settingEl,
  });
}
