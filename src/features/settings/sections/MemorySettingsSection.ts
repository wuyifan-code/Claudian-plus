import { Setting } from 'obsidian';

import { DEFAULT_GLOBAL_MEMORY_MAX_CHARS, DEFAULT_GLOBAL_MEMORY_MAX_LINES } from '../../../core/memory';
import { t } from '../../../i18n/i18n';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { confirmDelete } from '../../../shared/modals/ConfirmModal';
import { GlobalMemoryModal } from '../../../shared/modals/GlobalMemoryModal';
import type { SettingsSectionContext } from './types';

export function renderMemorySettingsCategory(
  container: HTMLElement,
  ctx: SettingsSectionContext,
): void {
  const card = ctx.createCard(container, t('settings.memory.heading'));

  const enabledSetting = new Setting(card)
    .setName(t('settings.memory.enabled.name'))
    .setDesc(t('settings.memory.enabled.desc'))
    .addToggle((toggle) =>
      toggle
        .setValue(ctx.plugin.settings.memoryEnabled !== false)
        .onChange(async (value) => {
          await ctx.plugin.mutateSettings((settings) => {
            settings.memoryEnabled = value;
          });
          ctx.rerenderCurrentCategory();
        }),
    );
  ctx.registerSearchEntry({
    categoryId: 'memory',
    categoryLabel: t('settings.category.memory') || 'Memory',
    settingKey: 'memory-enabled',
    name: t('settings.memory.enabled.name'),
    desc: t('settings.memory.enabled.desc'),
    targetEl: enabledSetting.settingEl,
  });

  if (ctx.plugin.settings.memoryEnabled === false) {
    return;
  }

  const maxLinesSetting = new Setting(card)
    .setName(t('settings.memory.maxLines.name'))
    .setDesc(t('settings.memory.maxLines.desc'))
    .addSlider((slider) => {
      slider
        .setLimits(50, 400, 25)
        .setValue(ctx.plugin.settings.memoryMaxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES)
        .setDynamicTooltip()
        .onChange((value) => {
          ctx.scheduleDebouncedSave('memoryMaxLines', () =>
            ctx.plugin.mutateSettings((settings) => {
              settings.memoryMaxLines = value;
            }),
          );
        });
    });
  ctx.registerSearchEntry({
    categoryId: 'memory',
    categoryLabel: t('settings.category.memory') || 'Memory',
    settingKey: 'memory-max-lines',
    name: t('settings.memory.maxLines.name'),
    desc: t('settings.memory.maxLines.desc'),
    targetEl: maxLinesSetting.settingEl,
  });

  const store = ctx.plugin.getGlobalMemoryStore?.();
  if (!store) {
    return;
  }

  const statusSetting = new Setting(card)
    .setName(t('settings.memory.status.name'))
    .setDesc(t('settings.memory.status.loading'));

  void (async () => {
    try {
      const snapshot = await store.readForPrompt({
        maxLines: ctx.plugin.settings.memoryMaxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES,
        maxChars: DEFAULT_GLOBAL_MEMORY_MAX_CHARS,
      });
      statusSetting.setDesc(
        snapshot.totalLines === 0
          ? t('settings.memory.status.empty', { path: store.getDisplayPath() })
          : t('settings.memory.status.summary', {
              path: store.getDisplayPath(),
              entries: snapshot.entryCount,
              lines: snapshot.totalLines,
            }),
      );
    } catch {
      statusSetting.setDesc(t('settings.memory.status.loadFailed'));
    }
  })();

  const manageSetting = new Setting(card)
    .setName(t('settings.memory.manage.name'))
    .setDesc(t('settings.memory.manage.desc'));

  manageSetting.addButton((button) => {
    button
      .setButtonText(t('settings.memory.manage.editBtn'))
      .setCta()
      .onClick(() => {
        new GlobalMemoryModal(ctx.app, {
          store,
          onSaved: () => ctx.rerenderCurrentCategory(),
        }).open();
      });
  });

  manageSetting.addButton((button) => {
    button
      .setButtonText(t('settings.memory.manage.clearBtn'))
      .setWarning()
      .onClick(async () => {
        const raw = await store.loadRaw();
        if (!raw.trim()) {
          feedbackBus.info('memory.alreadyEmpty', t('settings.memory.alreadyEmpty'), { scope: 'settings' });
          return;
        }
        const confirmed = await confirmDelete(ctx.app, t('settings.memory.clearConfirm'));
        if (!confirmed) return;
        const previous = await store.clear();
        feedbackBus.success('memory.cleared', t('settings.memory.cleared'), {
          scope: 'settings',
          actions: [
            {
              id: 'undo',
              label: t('common.undo'),
              run: async () => {
                await store.restoreContent(previous);
                ctx.rerenderCurrentCategory();
              },
            },
          ],
        });
        ctx.rerenderCurrentCategory();
      });
  });
}
