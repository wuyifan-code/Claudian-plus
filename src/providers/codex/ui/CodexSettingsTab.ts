import { Notice, Setting } from 'obsidian';

import { getRuntimeEnvironmentVariables } from '../../../core/providers/providerEnvironment';
import type { ProviderSettingsTabRenderer } from '../../../core/providers/types';
import { t } from '../../../i18n/i18n';
import {
  type CliInstallationCardHandle,
  renderCliInstallationCard,
} from '../../../shared/settings/CliInstallationCard';
import { inspectCliInstallation } from '../../../shared/settings/cliInstallationInspector';
import { renderEnvironmentSettingsSection } from '../../../shared/settings/EnvironmentSettingsSection';
import { applyProviderEnablementToggle } from '../../../shared/settings/ProviderEnablementToggle';
import { getHostnameKey } from '../../../utils/env';
import { getCodexWorkspaceServices } from '../app/CodexWorkspaceServices';
import { getDefaultCodexModel } from '../models';
import { findCodexBinaryPath, isWindowsStyleCliReference } from '../runtime/CodexBinaryLocator';
import { getCodexProviderSettings, updateCodexProviderSettings } from '../settings';
import { renderCodexModelPicker } from './CodexModelPicker';
import { CodexSkillSettings } from './CodexSkillSettings';
import { CodexSubagentSettings } from './CodexSubagentSettings';

export const codexSettingsTabRenderer: ProviderSettingsTabRenderer = {
  render(container, context) {
    const codexWorkspace = getCodexWorkspaceServices();
    const settingsBag = context.plugin.settings as unknown as Record<string, unknown>;
    const codexSettings = getCodexProviderSettings(settingsBag);
    const hostnameKey = getHostnameKey();
    const isWindowsHost = process.platform === 'win32';
    let installationMethod = codexSettings.installationMethod;
    const environmentModelPlaceholder = getDefaultCodexModel(codexSettings.discoveredModels)?.model
      ?? 'model-id';

    const refreshCodexModelCatalog = async (): Promise<void> => {
      const result = await codexWorkspace.refreshModelCatalog?.();
      if (result?.diagnostics) {
        new Notice(`Codex model discovery failed: ${result.diagnostics}`);
      }
    };

    // --- Setup ---

    new Setting(container).setName(t('settings.setup')).setHeading();

    const getCliPathCopy = (): { desc: string; placeholder: string } => {
      if (!isWindowsHost) {
        return {
          desc: t('settings.codex.cliPath.descUnix'),
          placeholder: '/usr/local/bin/codex',
        };
      }

      if (installationMethod === 'wsl') {
        return {
          desc: t('settings.codex.cliPath.descWsl'),
          placeholder: 'codex',
        };
      }

      return {
        desc: t('settings.codex.cliPath.descWindows'),
        placeholder: 'C:\\Users\\you\\AppData\\Roaming\\npm\\codex.exe',
      };
    };

    const isWslMode = (): boolean => isWindowsHost && installationMethod === 'wsl';
    const cliPathsByHost = { ...codexSettings.cliPathsByHost };
    let wslDistroSettingEl: HTMLElement | null = null;
    let wslDistroInputEl: HTMLInputElement | null = null;
    let cardHandle: CliInstallationCardHandle | null = null;

    const refreshInstallationMethodUI = (): void => {
      const cliCopy = getCliPathCopy();
      cardHandle?.cliPathHandle.setDescription(cliCopy.desc);
      cardHandle?.cliPathHandle.setPlaceholder(cliCopy.placeholder);
      void cardHandle?.cliPathHandle.revalidate();
      if (wslDistroSettingEl) {
        wslDistroSettingEl.toggleClass('claudian-plus-hidden', !isWslMode());
      }
      if (wslDistroInputEl) {
        wslDistroInputEl.disabled = !isWslMode();
      }
      void cardHandle?.refresh();
    };

    cardHandle = renderCliInstallationCard({
      container,
      cliName: 'Codex CLI',
      providerId: 'codex',
      icon: 'terminal',
      enablement: {
        name: t('settings.codex.enableProvider.name'),
        desc: t('settings.codex.enableProvider.desc'),
        getValue: () => getCodexProviderSettings(settingsBag).enabled,
        onChange: async (value, toggle) => {
          const applied = await applyProviderEnablementToggle(context, toggle, 'codex', value);
          if (applied && value) {
            await refreshCodexModelCatalog();
          }
        },
      },
      cliPath: {
        name: t('settings.codex.cliPath.name'),
        desc: getCliPathCopy().desc,
        binaryName: 'codex',
        placeholder: getCliPathCopy().placeholder,
        currentValue: codexSettings.cliPathsByHost[hostnameKey] || codexSettings.cliPath || '',
        inputClass: 'claudian-plus-settings-cli-path-input',
        getEnvPath: () => getRuntimeEnvironmentVariables(settingsBag, 'codex').PATH,
        detectCli: () => (isWslMode()
          ? 'codex'
          : findCodexBinaryPath(getRuntimeEnvironmentVariables(settingsBag, 'codex').PATH)),
        validateOverride: (value) => {
          if (!isWslMode()) {
            return undefined;
          }
          const trimmed = value.trim();
          if (!trimmed) {
            return null;
          }
          if (isWindowsStyleCliReference(trimmed)) {
            return t('settings.codex.cliPath.validation.wslWindowsPath');
          }
          return null;
        },
        onPersistPath: async (resolvedPath) => {
          if (resolvedPath) {
            cliPathsByHost[hostnameKey] = resolvedPath;
          } else {
            delete cliPathsByHost[hostnameKey];
          }

          await context.plugin.mutateSettings((settings) => {
            updateCodexProviderSettings(settings, {
              cliPath: '',
              cliPathsByHost: { ...cliPathsByHost },
            });
          });
          codexWorkspace.cliResolver?.reset();
          await context.plugin.recycleProviderRuntimes?.('codex');
        },
      },
      inspect: () => {
        const current = getCodexProviderSettings(settingsBag);
        const env = getRuntimeEnvironmentVariables(settingsBag, 'codex');
        const configuredPath = current.cliPathsByHost[hostnameKey] || current.cliPath;
        if (isWslMode()) {
          const distro = current.wslDistroOverride.trim();
          return inspectCliInstallation({
            resolvePath: () => codexWorkspace.cliResolver.resolveFromSettings(settingsBag),
            configuredPath,
            skipHostFileCheck: true,
            probeVersion: false,
            detail: distro ? `WSL (${distro})` : 'WSL',
          });
        }
        return inspectCliInstallation({
          resolvePath: () => (
            codexWorkspace.cliResolver?.resolveFromSettings(settingsBag)
              ?? findCodexBinaryPath(env.PATH)
          ),
          configuredPath,
          env,
        });
      },
      renderDetails: (detailsContainer) => {
        if (!isWindowsHost) {
          return;
        }
        new Setting(detailsContainer)
          .setName(t('settings.codex.installationMethod.name'))
          .setDesc(t('settings.codex.installationMethod.desc'))
          .addDropdown((dropdown) => {
            dropdown
              .addOption('native-windows', t('settings.codex.installationMethod.nativeWindows'))
              .addOption('wsl', t('settings.codex.installationMethod.wsl'))
              .setValue(installationMethod)
              .onChange(async (value) => {
                installationMethod = value === 'wsl' ? 'wsl' : 'native-windows';
                await context.plugin.mutateSettings((settings) => {
                  updateCodexProviderSettings(settings, { installationMethod });
                });
                codexWorkspace.cliResolver?.reset();
                refreshInstallationMethodUI();
                await refreshCodexModelCatalog();
              });
          });

        const wslDistroSetting = new Setting(detailsContainer)
          .setName(t('settings.codex.wslDistroOverride.name'))
          .setDesc(t('settings.codex.wslDistroOverride.desc'));

        wslDistroSettingEl = wslDistroSetting.settingEl;
        wslDistroSetting.addText((text) => {
          text
            .setPlaceholder('Ubuntu')
            .setValue(codexSettings.wslDistroOverride)
            .onChange(async (value) => {
              await context.plugin.mutateSettings((settings) => {
                updateCodexProviderSettings(settings, { wslDistroOverride: value });
              });
              codexWorkspace.cliResolver?.reset();
              void cardHandle?.refresh();
            });

          text.inputEl.addClass('claudian-plus-settings-cli-path-input');
          text.inputEl.disabled = !isWslMode();
          wslDistroInputEl = text.inputEl;
        });

        wslDistroSettingEl.toggleClass('claudian-plus-hidden', !isWslMode());
      },
    });

    // --- Safety ---

    new Setting(container).setName(t('settings.safety')).setHeading();

    new Setting(container)
      .setName(t('settings.codexSafeMode.name'))
      .setDesc(t('settings.codexSafeMode.desc'))
      .addDropdown((dropdown) => {
        dropdown
          .addOption('workspace-write', t('settings.codex.safeMode.workspaceWrite'))
          .addOption('read-only', t('settings.codex.safeMode.readOnly'))
          .setValue(codexSettings.safeMode)
          .onChange(async (value) => {
            await context.plugin.mutateSettings((settings) => {
              updateCodexProviderSettings(
                settings,
                { safeMode: value as 'workspace-write' | 'read-only' },
              );
            });
          });
      });

    // --- Models ---

    new Setting(container).setName(t('settings.models')).setHeading();

    renderCodexModelPicker(container, context, codexWorkspace);

    const SUMMARY_OPTIONS: { value: string; label: string }[] = [
      { value: 'auto', label: t('settings.codex.reasoningSummary.auto') },
      { value: 'concise', label: t('settings.codex.reasoningSummary.concise') },
      { value: 'detailed', label: t('settings.codex.reasoningSummary.detailed') },
      { value: 'none', label: t('settings.codex.reasoningSummary.off') },
    ];

    new Setting(container)
      .setName(t('settings.codex.reasoningSummary.name'))
      .setDesc(t('settings.codex.reasoningSummary.desc'))
      .addDropdown((dropdown) => {
        for (const opt of SUMMARY_OPTIONS) {
          dropdown.addOption(opt.value, opt.label);
        }
        dropdown.setValue(codexSettings.reasoningSummary);
        dropdown.onChange(async (value) => {
          await context.plugin.mutateSettings((settings) => {
            updateCodexProviderSettings(
              settings,
              { reasoningSummary: value as 'auto' | 'concise' | 'detailed' | 'none' },
            );
          });
        });
      });

    // --- Skills ---

    const codexCatalog = codexWorkspace.commandCatalog;
    if (codexCatalog) {
      new Setting(container).setName(t('settings.codex.skills.name')).setHeading();

      const skillsDesc = container.createDiv({ cls: 'claudian-plus-sp-settings-desc' });
      skillsDesc.createEl('p', {
        cls: 'setting-item-description',
        text: t('settings.codex.skills.desc'),
      });

      const skillsContainer = container.createDiv({ cls: 'claudian-plus-slash-commands-container' });
      new CodexSkillSettings(skillsContainer, codexCatalog, context.plugin.app);
    }

    context.renderHiddenProviderCommandSetting(container, 'codex', {
      name: t('settings.codex.skills.hiddenName'),
      desc: t('settings.codex.skills.hiddenDesc'),
      placeholder: t('settings.codex.skills.hiddenPlaceholder'),
    });

    // --- Subagents ---

    new Setting(container).setName(t('settings.codex.subagents.name')).setHeading();

    const subagentDesc = container.createDiv({ cls: 'claudian-plus-sp-settings-desc' });
    subagentDesc.createEl('p', {
      cls: 'setting-item-description',
      text: t('settings.codex.subagents.desc'),
    });

    const subagentContainer = container.createDiv({ cls: 'claudian-plus-slash-commands-container' });
    new CodexSubagentSettings(subagentContainer, codexWorkspace.subagentStorage, context.plugin.app, () => {
      void codexWorkspace.refreshAgentMentions?.();
    });

    // --- MCP Servers ---

    new Setting(container).setName(t('settings.mcpServers.name')).setHeading();
    const mcpNotice = container.createDiv({ cls: 'claudian-plus-mcp-settings-desc' });
    const mcpDesc = mcpNotice.createEl('p', { cls: 'setting-item-description' });
    mcpDesc.appendText(t('settings.codex.mcp.descBeforeCommand'));
    mcpDesc.createEl('code').appendText('codex mcp');
    mcpDesc.appendText(t('settings.codex.mcp.descAfterCommand'));
    mcpDesc.createEl('a', {
      text: t('settings.codex.mcp.learnMore'),
      href: 'https://developers.openai.com/codex/mcp',
    });

    // --- Environment ---

    renderEnvironmentSettingsSection({
      container,
      plugin: context.plugin,
      scope: 'provider:codex',
      heading: t('settings.environment'),
      name: t('settings.codex.environment.name'),
      desc: t('settings.codex.environment.desc'),
      placeholder: `OPENAI_API_KEY=your-key\nOPENAI_BASE_URL=https://api.openai.com/v1\nOPENAI_MODEL=${environmentModelPlaceholder}\nCODEX_SANDBOX=workspace-write`,
      renderCustomContextLimits: (target) => context.renderCustomContextLimits(target, 'codex'),
    });
  },
};
