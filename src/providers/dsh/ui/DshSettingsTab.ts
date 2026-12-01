import { type ButtonComponent, Notice, Setting, type TextComponent } from 'obsidian';

import { ProviderWorkspaceRegistry } from '../../../core/providers/ProviderWorkspaceRegistry';
import type { ProviderSettingsTabRenderer } from '../../../core/providers/types';
import { localeText, t } from '../../../i18n/i18n';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { renderEnvironmentSettingsSection } from '../../../shared/settings/EnvironmentSettingsSection';
import { applyProviderEnablementToggle } from '../../../shared/settings/ProviderEnablementToggle';
import { getHostnameKey } from '../../../utils/env';
import { detectDshDesktopInstall } from '../runtime/DshDesktopInstall';
import { getDshProviderSettings, updateDshProviderSettings } from '../settings';

export const dshSettingsTabRenderer: ProviderSettingsTabRenderer = {
  render(container, context) {
    const settings = context.plugin.settings as unknown as Record<string, unknown>;
    const current = getDshProviderSettings(settings);
    let refreshButton: ButtonComponent | undefined;
    let pathText: TextComponent | undefined;
    new Setting(container)
      .setName(localeText('启用 DeepSeek Harness', 'Enable DeepSeek Harness'))
      .setDesc(localeText(
        '使用本机安装的 DeepSeek Harness（桌面端或 npm CLI）及其原生配置。',
        'Use the installed DeepSeek Harness (Desktop app or npm CLI) and its native configuration.',
      ))
      .addToggle(toggle => toggle.setValue(current.enabled).onChange(async value => {
        await applyProviderEnablementToggle(context, toggle, 'dsh', value);
        refreshButton?.setDisabled(!getDshProviderSettings(settings).enabled);
      }));

    new Setting(container)
      .setName(localeText('安装路径', 'Installation path'))
      .setDesc(localeText(
        '桌面安装目录、桌面可执行文件，或 npm dsh 路径。留空则先找桌面安装，再退回 PATH 中的 dsh。',
        'Desktop installation directory, Desktop executable, or npm dsh path. Leave empty to detect the Desktop app first, then fall back to dsh on PATH.',
      ))
      .addText(text => {
        pathText = text;
        text
          .setValue(current.cliPathsByHost[getHostnameKey()] ?? current.cliPath)
          .setPlaceholder(localeText('留空以自动检测', 'Leave empty to auto-detect'))
          .onChange(async value => {
            await context.plugin.mutateSettings(bag => {
              const paths = { ...getDshProviderSettings(bag).cliPathsByHost };
              if (value.trim()) paths[getHostnameKey()] = value.trim();
              else delete paths[getHostnameKey()];
              updateDshProviderSettings(bag, { cliPath: '', cliPathsByHost: paths, models: [] });
            });
            ProviderWorkspaceRegistry.getCliResolver('dsh')?.reset();
            await context.plugin.recycleProviderRuntimes?.('dsh');
            context.refreshModelSelectors();
          });
      })
      .addButton(button => button.setButtonText(t('settings.cliPath.autoDetect')).onClick(async () => {
        button.setDisabled(true);
        try {
          const install = await detectDshDesktopInstall();
          if (!install) {
            feedbackBus.info(
              'dsh.desktop.missing',
              'No DeepSeek Harness Desktop installation was found. Enter its directory manually.',
            );
            return;
          }
          await context.plugin.mutateSettings(bag => {
            updateDshProviderSettings(bag, {
              cliPath: '', cliPathsByHost: { ...getDshProviderSettings(bag).cliPathsByHost, [getHostnameKey()]: install.root },
              models: [],
            });
          });
          pathText?.setValue(install.root);
          ProviderWorkspaceRegistry.getCliResolver('dsh')?.reset();
          await context.plugin.recycleProviderRuntimes?.('dsh');
          context.refreshModelSelectors();
          feedbackBus.success(
            'dsh.desktop.found',
            `Found DeepSeek Harness ${install.version ?? ''}`.trim(),
          );
        } finally {
          button.setDisabled(false);
        }
      }));

    new Setting(container)
      .setName(localeText('启动超时（毫秒）', 'Startup timeout (ms)'))
      .setDesc(localeText('原生服务的启动等待时间，范围为 1000 至 600000 毫秒。', 'Time allowed for the native host to start, between 1000 and 600000 milliseconds.'))
      .addText(text => text.setValue(String(current.startupTimeoutMs)).onChange(async value => {
        const timeout = Number(value);
        if (!Number.isFinite(timeout) || timeout < 1000 || timeout > 600000 || !Number.isInteger(timeout)) return;
        await context.plugin.mutateSettings(bag => { updateDshProviderSettings(bag, { startupTimeoutMs: timeout }); });
      }));

    new Setting(container)
      .setName(localeText('原生模型目录', 'Native model catalog'))
      .setDesc(localeText(
        '从原生服务刷新模型。插件启动桌面安装自带的运行时（自带 Node，无需额外安装），并沿用桌面配置里的提供商与默认模型；凭证仍由 DeepSeek Harness 管理。',
        'Refresh models from the native host. This plugin boots the runtime shipped with the Desktop app (no extra Node install) and inherits the providers and default model from the Desktop configuration; credentials stay managed by DeepSeek Harness.',
      ))
      .addButton(button => {
        refreshButton = button;
        button.setButtonText(localeText('刷新模型', 'Refresh models')).setDisabled(!current.enabled).onClick(async () => {
          if (!getDshProviderSettings(settings).enabled) return;
          button.setDisabled(true);
          try {
            await ProviderWorkspaceRegistry.ensureInitialized(context.plugin, 'dsh', 'model-catalog-refresh');
            const result = await ProviderWorkspaceRegistry.refreshModelCatalog('dsh');
            context.refreshModelSelectors();
            context.refreshTitleGenerationModelOptions();
            new Notice(result.diagnostics ?? localeText('已刷新 DeepSeek Harness 模型目录。', 'DeepSeek Harness model catalog refreshed.'));
          } catch {
            new Notice(localeText('无法刷新模型目录，请检查 DeepSeek Harness 原生 CLI 配置。', 'Could not refresh the DeepSeek Harness model catalog. Check the native CLI configuration.'));
          } finally {
            button.setDisabled(!getDshProviderSettings(settings).enabled);
          }
        });
      });

    renderEnvironmentSettingsSection({
      container, plugin: context.plugin, scope: 'provider:dsh',
      name: localeText('DeepSeek Harness 环境变量', 'DeepSeek Harness environment variables'),
      desc: localeText('传递给 DeepSeek Harness 的环境变量。原生配置和凭证由 DeepSeek Harness 管理。', 'Environment variables passed to DeepSeek Harness. Native profiles and credentials remain managed by DeepSeek Harness.'),
      placeholder: 'DSH_HOME=/path/to/deepseek-harness',
    });
  },
};
