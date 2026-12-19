import { setIcon, Setting, type ToggleComponent } from 'obsidian';

import { ProviderRegistry } from '../../core/providers/ProviderRegistry';
import { t } from '../../i18n/i18n';
import { createProviderIconSvg } from '../icons';
import type { CliInstallationInfo } from './cliInstallationInspector';
import {
  type ProviderCliPathSettingHandle,
  renderProviderCliPathSetting,
  type RenderProviderCliPathSettingOptions,
} from './ProviderCliPathSetting';

export interface CliInstallationEnablementOptions {
  name: string;
  desc: string;
  getValue: () => boolean;
  onChange: (value: boolean, toggle: ToggleComponent) => Promise<void> | void;
}

export interface RenderCliInstallationCardOptions {
  container: HTMLElement;
  /** Provider display label in the card header (e.g. "Claude Code", "Codex CLI"). */
  cliName: string;
  /** Provider ID used for optional brand accent class (`claudian-plus-cli-card--<id>`). */
  providerId: string;
  /** Obsidian Lucide icon name rendered inside the status badge (defaults to "terminal"). */
  icon?: string;
  /** Inline enablement toggle rendered in the card header (optional). */
  enablement?: CliInstallationEnablementOptions;
  /** CLI path field options (rendered inside the expandable card body). */
  cliPath: Omit<RenderProviderCliPathSettingOptions, 'container' | 'onAfterChange'>;
  /** Async inspector returning live status, version, source, and resolved path. */
  inspect: () => Promise<CliInstallationInfo>;
  /** Optional hook to render additional setup rows (e.g. Windows Native/WSL target) inside the body. */
  renderDetails?: (detailsContainer: HTMLElement) => void;
  /** Optional callback notified whenever an inspection finishes. */
  onInspectComplete?: (info: CliInstallationInfo) => void;
}

export interface CliInstallationCardHandle {
  refresh: () => Promise<void>;
  cliPathHandle: ProviderCliPathSettingHandle;
  setExpanded: (expanded: boolean) => void;
}

let cardIdCounter = 0;

function formatVersionBadge(info: CliInstallationInfo): string {
  if (info.status !== 'found') {
    return '';
  }
  if (info.version) {
    return `v${info.version.replace(/^v/i, '')}`;
  }
  return '';
}

function formatStatusLabel(info: CliInstallationInfo): string {
  if (info.status !== 'found') {
    return t('settings.cliInstallation.notFound');
  }
  const base = info.source === 'custom'
    ? t('settings.cliInstallation.custom')
    : t('settings.cliInstallation.auto');
  return info.detail ? `${base} · ${info.detail}` : base;
}

function renderProviderBrandIcon(
  iconWrap: HTMLElement,
  providerId: string,
  fallbackIcon: string,
): void {
  try {
    const icon = ProviderRegistry.getChatUIConfig(providerId).getProviderIcon?.();
    if (icon && typeof iconWrap.createSvg === 'function') {
      createProviderIconSvg(icon, {
        dataProvider: providerId,
        height: 18,
        parent: iconWrap,
        width: 18,
      });
      return;
    }
  } catch {
    // Unregistered provider IDs (e.g. isolated unit tests) fall back to Lucide.
  }
  if (typeof setIcon === 'function') {
    setIcon(iconWrap, fallbackIcon);
  }
}

/**
 * Renders a unified, collapsible CLI installation status card modeled on
 * Claudian's provider header: live status dot (checking / found / missing),
 * detected version badge, source label, active resolved path, inline provider
 * enablement toggle, re-detect action, and expandable CLI path editor.
 */
export function renderCliInstallationCard(
  options: RenderCliInstallationCardOptions,
): CliInstallationCardHandle {
  const { container, cliName, providerId, enablement, cliPath, inspect, renderDetails, onInspectComplete } = options;

  // Defensive fallback for minimal unit-test mock containers without Obsidian DOM helpers.
  if (typeof container?.createDiv !== 'function') {
    if (enablement) {
      new Setting(container)
        .setName(enablement.name)
        .setDesc(enablement.desc)
        .addToggle((toggle) => {
          toggle
            .setValue(enablement.getValue())
            .onChange(async (value) => {
              await enablement.onChange(value, toggle);
            });
        });
    }
    const cliPathHandle = renderProviderCliPathSetting({
      ...cliPath,
      container,
    });
    renderDetails?.(container);
    return {
      refresh: async () => {
        try {
          const info = await inspect();
          onInspectComplete?.(info);
        } catch {
          // Ignore probe errors in non-DOM test environments.
        }
      },
      cliPathHandle,
      setExpanded: () => undefined,
    };
  }

  let inspectGeneration = 0;
  let userToggledExpansion = false;
  let isExpanded = false;

  const card = container.createDiv({
    cls: `claudian-plus-cli-installation claudian-plus-cli-installation--${providerId}`,
  });
  const heading = card.createDiv({ cls: 'claudian-plus-cli-installation-heading' });

  const headerBtn = heading.createEl('button', {
    cls: 'claudian-plus-cli-installation-header',
    attr: {
      type: 'button',
      'aria-label': t('settings.cliInstallation.disclosure', { name: cliName }),
      'aria-expanded': 'false',
    },
  });

  const iconWrap = headerBtn.createSpan({
    cls: 'claudian-plus-cli-installation-icon',
    attr: { 'aria-hidden': 'true' },
  });
  renderProviderBrandIcon(iconWrap, providerId, options.icon ?? 'terminal');
  const statusDot = iconWrap.createSpan({ cls: 'claudian-plus-cli-installation-dot' });
  statusDot.setAttribute?.('data-state', 'checking');

  const summary = headerBtn.createSpan({ cls: 'claudian-plus-cli-installation-summary' });
  const titleRow = summary.createSpan({ cls: 'claudian-plus-cli-installation-title' });
  titleRow.createSpan({ cls: 'claudian-plus-cli-installation-name', text: cliName });
  const versionEl = titleRow.createSpan({ cls: 'claudian-plus-cli-installation-version' });

  const metaRow = summary.createSpan({ cls: 'claudian-plus-cli-installation-meta' });
  const statusEl = metaRow.createSpan({
    cls: 'claudian-plus-cli-installation-status',
    attr: { role: 'status' },
  });
  const inlinePathEl = metaRow.createSpan({ cls: 'claudian-plus-cli-installation-inline-path' });

  const chevronEl = headerBtn.createSpan({
    cls: 'claudian-plus-cli-installation-chevron',
    text: '›',
    attr: { 'aria-hidden': 'true' },
  });

  const controlsEl = heading.createDiv({ cls: 'claudian-plus-cli-installation-controls' });
  const refreshBtn = controlsEl.createEl('button', {
    cls: 'claudian-plus-settings-action-btn claudian-plus-cli-installation-refresh',
    attr: {
      type: 'button',
      'aria-label': t('settings.cliInstallation.refresh'),
      title: t('settings.cliInstallation.refresh'),
    },
  });
  if (typeof setIcon === 'function') {
    setIcon(refreshBtn, 'refresh-cw');
  }

  if (enablement) {
    const enablementEl = controlsEl.createDiv({ cls: 'claudian-plus-cli-installation-enablement' });
    new Setting(enablementEl)
      .setName(enablement.name)
      .setDesc(enablement.desc)
      .addToggle((toggle) => {
        toggle
          .setValue(enablement.getValue())
          .onChange(async (value) => {
            await enablement.onChange(value, toggle);
          });
      });
  }

  const body = card.createDiv({ cls: 'claudian-plus-cli-installation-body claudian-plus-hidden' });
  const bodyId = `claudian-plus-cli-installation-${++cardIdCounter}`;
  body.setAttribute?.('id', bodyId);
  headerBtn.setAttribute?.('aria-controls', bodyId);

  const setExpanded = (nextExpanded: boolean): void => {
    isExpanded = nextExpanded;
    body.toggleClass('claudian-plus-hidden', !nextExpanded);
    headerBtn.setAttribute?.('aria-expanded', String(nextExpanded));
    chevronEl.setText?.(nextExpanded ? '⌄' : '›');
  };

  headerBtn.addEventListener?.('click', () => {
    userToggledExpansion = true;
    setExpanded(!isExpanded);
  });

  const locationRow = body.createDiv({ cls: 'claudian-plus-cli-installation-location' });
  locationRow.createSpan({
    cls: 'claudian-plus-cli-installation-location-label',
    text: t('settings.cliInstallation.resolvedPathLabel'),
  });
  const locationPathEl = locationRow.createSpan({ cls: 'claudian-plus-cli-installation-path' });

  const refresh = async (): Promise<void> => {
    const generation = ++inspectGeneration;
    statusDot.setAttribute?.('data-state', 'checking');
    versionEl.setText?.('');
    statusEl.setText?.(t('settings.cliInstallation.checking'));
    inlinePathEl.setText?.('');
    locationPathEl.setText?.(t('settings.cliInstallation.checking'));
    refreshBtn.toggleClass?.('is-spinning', true);

    try {
      const info = await inspect();
      if (generation !== inspectGeneration) return;

      statusDot.setAttribute?.('data-state', info.status);
      const versionBadge = formatVersionBadge(info);
      versionEl.setText?.(versionBadge);
      versionEl.toggleClass?.('claudian-plus-hidden', !versionBadge);

      statusEl.setText?.(formatStatusLabel(info));

      const pathText = info.path ?? t('settings.cliInstallation.notFound');
      inlinePathEl.setText?.(info.path ?? '');
      inlinePathEl.setAttribute?.('title', info.path ?? '');
      locationPathEl.setText?.(pathText);
      locationPathEl.setAttribute?.('title', info.path ?? '');

      if (!userToggledExpansion && info.status === 'missing') {
        setExpanded(true);
      }
      onInspectComplete?.(info);
    } catch {
      if (generation !== inspectGeneration) return;
      statusDot.setAttribute?.('data-state', 'missing');
      versionEl.setText?.('');
      versionEl.toggleClass?.('claudian-plus-hidden', true);
      statusEl.setText?.(t('settings.cliInstallation.checkFailed'));
      inlinePathEl.setText?.('');
      locationPathEl.setText?.(t('settings.cliInstallation.checkFailed'));
      if (!userToggledExpansion) {
        setExpanded(true);
      }
    } finally {
      if (generation === inspectGeneration) {
        refreshBtn.toggleClass?.('is-spinning', false);
      }
    }
  };

  refreshBtn.addEventListener?.('click', (event: Event) => {
    event.stopPropagation?.();
    void refresh();
  });

  const cliPathHandle = renderProviderCliPathSetting({
    ...cliPath,
    container: body,
    onAfterChange: () => {
      void refresh();
    },
  });

  if (renderDetails) {
    const detailsEl = body.createDiv({ cls: 'claudian-plus-cli-installation-details' });
    renderDetails(detailsEl);
  }

  void refresh();

  return {
    refresh,
    cliPathHandle,
    setExpanded,
  };
}
