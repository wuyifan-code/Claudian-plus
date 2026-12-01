import { setIcon } from 'obsidian';
import * as os from 'os';
import * as path from 'path';

import type { McpServerManager } from '../../../core/mcp/McpServerManager';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { normalizeReasoningOptions } from '../../../core/providers/reasoning';
import type {
  ProviderCapabilities,
  ProviderChatUIConfig,
  ProviderModeSelectorConfig,
  ProviderPermissionModeToggleConfig,
  ProviderReasoningOption,
  ProviderServiceTierToggleConfig,
  ProviderUIOption,
} from '../../../core/providers/types';
import { resolveSandboxMode } from '../../../core/security/sandboxMode';
import type {
  ManagedMcpServer,
  UsageInfo,
} from '../../../core/types';
import type { SandboxMode } from '../../../core/types/settings';
import { t } from '../../../i18n/i18n';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import { appendCheckIcon, appendMcpIcon, createProviderIconSvg } from '../../../shared/icons';
import { createPermissionIcon, type PermissionGlyph } from '../../../shared/icons/permissionIcons';
import { filterValidPaths, findConflictingPath, isDuplicatePath, isValidDirectoryPath, validateDirectoryPath } from '../../../utils/externalContext';
import { expandHomePath, normalizePathForFilesystem } from '../../../utils/path';
import { createEffortSlider, type EffortSlider } from './EffortSlider';
import { computePopoverShift } from './popoverPlacement';

interface ElectronOpenDialogResult {
  canceled: boolean;
  filePaths: string[];
}

interface ElectronRemoteApi {
  dialog: {
    showOpenDialog(options: { properties: string[]; title: string }): Promise<ElectronOpenDialogResult>;
  };
}

function runToolbarAction(action: () => Promise<void>, failureMessage: string): void {
  void action().catch(() => {
    feedbackBus.retryable('toolbar.action.failed', failureMessage, action);
  });
}

/** Narrows the settings bag's index signature into the context-limit record. */
function resolveContextLimitBag(value: unknown): Record<string, number> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, number>
    : undefined;
}

export interface ToolbarSettings {
  model: string;
  thinkingBudget: string;
  effortLevel: string;
  serviceTier: string;
  permissionMode: string;
  [key: string]: unknown;
}

export interface ToolbarCallbacks {
  onModelChange: (model: string) => Promise<void>;
  onModeChange: (mode: string) => Promise<void>;
  onThinkingBudgetChange: (budget: string) => Promise<void>;
  onEffortLevelChange: (effort: string) => Promise<void>;
  onServiceTierChange: (serviceTier: string) => Promise<void>;
  onPermissionModeChange: (mode: string) => Promise<void>;
  /** Persists the sandbox axis; the selector is hidden when omitted. */
  onSandboxModeChange?: (mode: SandboxMode) => Promise<void>;
  /** Persists a context capacity for the active model; `null` clears the pin. Omit to keep the meter read-only. */
  onContextWindowChange?: (tokens: number | null) => Promise<void>;
  onInterrupt?: () => void;
  isStreaming?: () => boolean;
  getSettings: () => ToolbarSettings;
  getEnvironmentVariables?: () => string;
  getUIConfig: () => ProviderChatUIConfig;
  getCapabilities: () => ProviderCapabilities;
}

export class ModelSelector {
  private container: HTMLElement;
  private buttonEl: HTMLElement | null = null;
  private dropdownEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private listContainerEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;
  private isOpen = false;
  private searchQuery = '';
  private highlightedIndex = 0;
  private filteredOptions: ProviderUIOption[] = [];
  private documentClickListener: ((e: MouseEvent) => void) | null = null;
  private onOpenCallback: (() => void) | null = null;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-model-selector' });
    this.render();
    this.setupGlobalListeners();
  }

  onOpen(cb: () => void) {
    this.onOpenCallback = cb;
  }

  private setupGlobalListeners() {
    this.documentClickListener = (e: MouseEvent) => {
      if (!this.isOpen) return;
      const target = e.target as Node | null;
      if (target && !this.container.contains(target)) {
        this.close();
      }
    };
    const doc = this.container.ownerDocument ?? activeDocument;
    doc.addEventListener?.('click', this.documentClickListener);
  }

  destroy() {
    const doc = this.container.ownerDocument ?? activeDocument;
    if (this.documentClickListener) {
      doc.removeEventListener?.('click', this.documentClickListener);
      this.documentClickListener = null;
    }
  }

  private getAvailableModels(): ProviderUIOption[] {
    const settings = this.callbacks.getSettings();
    const uiConfig = this.callbacks.getUIConfig();
    return uiConfig.getModelOptions({
      ...settings,
      environmentVariables: this.callbacks.getEnvironmentVariables?.(),
    });
  }

  private render() {
    this.container.empty();

    this.buttonEl = this.container.createDiv({
      cls: 'claudian-plus-model-btn',
      attr: { role: 'button', tabindex: '0', 'aria-haspopup': 'listbox' },
    });

    this.buttonEl.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggle();
    });

    this.buttonEl.addEventListener('keydown', (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') {
        e.preventDefault();
        this.open();
      }
    });

    this.updateDisplay();

    this.dropdownEl = this.container.createDiv({ cls: 'claudian-plus-model-dropdown' });
    this.renderDropdownContent();
  }

  toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.onOpenCallback?.();
    this.searchQuery = '';
    this.container.addClass('is-open');
    this.dropdownEl?.addClass('is-open');
    this.renderDropdownContent();
    window.setTimeout(() => {
      this.searchInputEl?.focus();
    }, 10);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.removeClass('is-open');
    this.dropdownEl?.removeClass('is-open');
  }

  updateDisplay() {
    if (!this.buttonEl) return;
    const currentModel = this.callbacks.getSettings().model;
    const models = this.getAvailableModels();
    const modelInfo = models.find(m => m.value === currentModel);
    const displayModel = modelInfo || models[0];

    this.buttonEl.empty();

    const icon = displayModel?.providerIcon ?? this.callbacks.getUIConfig().getProviderIcon?.();
    if (icon) {
      createProviderIconSvg(icon, {
        className: 'claudian-plus-model-btn-icon',
        height: 12,
        parent: this.buttonEl,
        width: 12,
      });
    }

    const labelEl = this.buttonEl.createSpan({ cls: 'claudian-plus-model-label' });
    labelEl.setText(displayModel?.label || 'Unknown');

    const chevronEl = this.buttonEl.createSpan({ cls: 'claudian-plus-model-chevron' });
    chevronEl.setText('▾');
  }

  private renderDropdownContent(preFetchedModels?: ProviderUIOption[]) {
    if (!this.dropdownEl) return;
    this.dropdownEl.empty();

    const models = preFetchedModels ?? this.getAvailableModels();
    const showSearch = models.length >= 4;

    if (showSearch) {
      const searchContainer = this.dropdownEl.createDiv({ cls: 'claudian-plus-model-search-container' });
      const searchWrapper = searchContainer.createDiv({ cls: 'claudian-plus-model-search-wrapper' });

      this.searchInputEl = searchWrapper.createEl('input', {
        cls: 'claudian-plus-model-search-input',
        type: 'text',
        attr: { placeholder: 'Search models...', spellcheck: 'false' },
      });
      this.searchInputEl.value = this.searchQuery;

      if (this.searchQuery) {
        const clearBtn = searchWrapper.createSpan({ cls: 'claudian-plus-model-search-clear', text: '×' });
        clearBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.searchQuery = '';
          if (this.searchInputEl) this.searchInputEl.value = '';
          this.renderList();
          this.searchInputEl?.focus();
        });
      }

      this.searchInputEl.addEventListener('input', () => {
        this.searchQuery = this.searchInputEl?.value.trim().toLowerCase() ?? '';
        this.highlightedIndex = 0;
        this.renderList();
      });

      this.searchInputEl.addEventListener('keydown', (e: KeyboardEvent) => {
        this.handleKeyboardNav(e);
      });
    }

    this.listContainerEl = this.dropdownEl.createDiv({ cls: 'claudian-plus-model-list' });
    this.renderList(models);
  }

  private filterModels(models: ProviderUIOption[]): ProviderUIOption[] {
    if (!this.searchQuery) {
      return models;
    }
    const q = this.searchQuery.toLowerCase();
    return models.filter((m) => {
      const labelMatch = m.label.toLowerCase().includes(q);
      const valueMatch = m.value.toLowerCase().includes(q);
      const groupMatch = m.group?.toLowerCase().includes(q) ?? false;
      const descMatch = m.description?.toLowerCase().includes(q) ?? false;
      const badgeMatch = m.badges?.some(b => b.toLowerCase().includes(q)) ?? false;
      return labelMatch || valueMatch || groupMatch || descMatch || badgeMatch;
    });
  }

  private renderList(preFetchedModels?: ProviderUIOption[]) {
    if (!this.listContainerEl) return;
    this.listContainerEl.empty();

    const currentModel = this.callbacks.getSettings().model;
    const filtered = this.filterModels(preFetchedModels ?? this.getAvailableModels());
    this.filteredOptions = filtered;

    if (filtered.length === 0) {
      this.listContainerEl.createDiv({
        cls: 'claudian-plus-model-empty',
        text: `No models match "${this.searchQuery}"`,
      });
      return;
    }

    // Resolve active provider metadata and default icon once instead of per model row.
    const activeProviderId = this.callbacks.getCapabilities?.()?.providerId;
    let activeProviderName = '';
    if (activeProviderId) {
      try {
        activeProviderName = ProviderRegistry.getProviderDisplayName(activeProviderId);
      } catch {
        activeProviderName = '';
      }
    }
    const defaultProviderIcon = this.callbacks.getUIConfig().getProviderIcon?.() ?? null;

    let lastGroup: string | undefined;
    filtered.forEach((model, index) => {
      if (model.group && model.group !== lastGroup) {
        const groupHeader = this.listContainerEl!.createDiv({ cls: 'claudian-plus-model-group claudian-plus-model-group-header' });
        groupHeader.setText(model.group);
        lastGroup = model.group;
      }

      const isSelected = model.value === currentModel;
      const isHighlighted = index === this.highlightedIndex;

      const optionEl = this.listContainerEl!.createDiv({
        cls: `claudian-plus-model-option${isSelected ? ' selected' : ''}${isHighlighted ? ' highlighted' : ''}`,
        attr: { role: 'option', 'aria-selected': isSelected ? 'true' : 'false' },
      });

      const isCrossProviderGroup = Boolean(
        model.group
          && activeProviderName
          && model.group !== activeProviderName,
      );
      const icon = model.providerIcon ?? (isCrossProviderGroup ? null : defaultProviderIcon);
      if (icon) {
        createProviderIconSvg(icon, {
          className: 'claudian-plus-model-provider-icon',
          height: 14,
          parent: optionEl,
          width: 14,
        });
      }

      optionEl.createSpan({ cls: 'claudian-plus-model-option-label', text: model.label });

      const badges = this.resolveBadges(model);
      if (badges.length > 0) {
        const badgesContainer = optionEl.createSpan({ cls: 'claudian-plus-model-badges' });
        for (const badge of badges) {
          badgesContainer.createSpan({
            cls: `claudian-plus-model-badge ${this.getBadgeClass(badge)}`,
            text: badge,
          });
        }
      }

      if (model.description) {
        optionEl.setAttribute('title', model.description);
      }

      optionEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.selectModel(model.value);
      });

      optionEl.addEventListener('mouseenter', () => {
        this.highlightedIndex = index;
        this.updateHighlight();
      });
    });
  }

  private resolveBadges(model: ProviderUIOption): string[] {
    return [...(model.badges ?? [])];
  }

  private getBadgeClass(badge: string): string {
    if (badge.includes('Reasoning') || badge.includes('Thinking')) {
      return 'claudian-plus-model-badge--reasoning';
    }
    if (badge.includes('1M') || badge.includes('200k') || badge.includes('128k')) {
      return 'claudian-plus-model-badge--context';
    }
    if (badge.includes('Default') || badge.includes('默认')) {
      return 'claudian-plus-model-badge--default';
    }
    return 'claudian-plus-model-badge--default';
  }

  private updateHighlight() {
    if (!this.listContainerEl) return;
    const options = this.listContainerEl.querySelectorAll('.claudian-plus-model-option');
    options.forEach((opt, idx) => {
      if (idx === this.highlightedIndex) {
        opt.addClass('highlighted');
        (opt as HTMLElement).scrollIntoView?.({ block: 'nearest' });
      } else {
        opt.removeClass('highlighted');
      }
    });
  }

  private handleKeyboardNav(e: KeyboardEvent) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (this.filteredOptions.length > 0) {
        this.highlightedIndex = (this.highlightedIndex + 1) % this.filteredOptions.length;
        this.updateHighlight();
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (this.filteredOptions.length > 0) {
        this.highlightedIndex = (this.highlightedIndex - 1 + this.filteredOptions.length) % this.filteredOptions.length;
        this.updateHighlight();
      }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = this.filteredOptions[this.highlightedIndex];
      if (target) {
        this.selectModel(target.value);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      this.buttonEl?.focus();
    }
  }

  private selectModel(modelValue: string) {
    this.close();
    runToolbarAction(async () => {
      await this.callbacks.onModelChange(modelValue);
      this.updateDisplay();
      this.renderDropdownContent();
    }, 'Failed to change model');
  }

  renderOptions() {
    this.renderDropdownContent();
  }
}

export class ModeSelector {
  private container: HTMLElement;
  private labelEl: HTMLElement | null = null;
  private toggleEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-mode-selector' });
    this.render();
  }

  private getSelectorConfig(): ProviderModeSelectorConfig | null {
    return this.callbacks.getUIConfig().getModeSelector?.(this.callbacks.getSettings()) ?? null;
  }

  private render() {
    this.container.empty();

    this.labelEl = this.container.createSpan({ cls: 'claudian-plus-mode-label' });
    this.toggleEl = this.container.createDiv({ cls: 'claudian-plus-toggle-switch' });

    this.toggleEl.addEventListener('click', () => {
      runToolbarAction(() => this.toggle(), 'Failed to change mode');
    });

    this.updateDisplay();
  }

  /** Resolves the active/inactive option pair for a two-option toggle. */
  private resolveOptionPair(
    selectorConfig: ProviderModeSelectorConfig,
  ): { active: ProviderUIOption; inactive: ProviderUIOption } {
    const [first, second] = selectorConfig.options;
    const active = selectorConfig.activeValue
      ? selectorConfig.options.find((option) => option.value === selectorConfig.activeValue) ?? second
      : second;
    const inactive = active.value === first.value ? second : first;
    return { active, inactive };
  }

  updateDisplay() {
    if (!this.toggleEl || !this.labelEl) {
      return;
    }

    const selectorConfig = this.getSelectorConfig();
    if (!selectorConfig || selectorConfig.options.length !== 2) {
      this.container.addClass('claudian-plus-hidden');
      return;
    }

    this.container.removeClass('claudian-plus-hidden');
    const { active, inactive } = this.resolveOptionPair(selectorConfig);
    const currentOption = selectorConfig.options.find((option) => option.value === selectorConfig.value)
      ?? selectorConfig.options[0];
    const isActive = currentOption.value === active.value;

    this.labelEl.setText(currentOption.label || selectorConfig.label);
    this.labelEl.toggleClass('active', isActive);
    if (isActive) {
      this.toggleEl.addClass('active');
    } else {
      this.toggleEl.removeClass('active');
    }

    const titleParts = [`${inactive.label} <-> ${active.label}`];
    if (currentOption.description) {
      titleParts.push(currentOption.description);
    }
    this.container.setAttribute('title', titleParts.join('\n'));
  }

  renderOptions() {
    this.updateDisplay();
  }

  private async toggle() {
    const selectorConfig = this.getSelectorConfig();
    if (!selectorConfig || selectorConfig.options.length !== 2) {
      return;
    }

    const { active, inactive } = this.resolveOptionPair(selectorConfig);
    const nextValue = selectorConfig.value === active.value ? inactive.value : active.value;
    await this.callbacks.onModeChange(nextValue);
    this.updateDisplay();
  }
}

export class ThinkingBudgetSelector {
  private container: HTMLElement;
  private effortEl: HTMLElement | null = null;
  private effortGearsEl: HTMLElement | null = null;
  private effortCurrentEl: HTMLElement | null = null;
  private effortOptionsEl: HTMLElement | null = null;
  private effortSlider: EffortSlider | null = null;
  private budgetEl: HTMLElement | null = null;
  private budgetGearsEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;
  private isOpen = false;
  private onOpenCallback: (() => void) | null = null;
  private documentClickListener: ((e: MouseEvent) => void) | null = null;
  private containerKeyListener: ((e: KeyboardEvent) => void) | null = null;
  private effortPopoverObserver: ResizeObserver | null = null;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-thinking-selector' });
    this.render();
    this.setupGlobalListeners();
  }

  onOpen(cb: () => void) {
    this.onOpenCallback = cb;
  }

  open() {
    if (this.isOpen) return;
    this.isOpen = true;
    this.onOpenCallback?.();
    this.container.addClass('is-open');
    this.effortGearsEl?.addClass('is-open');
    this.budgetGearsEl?.addClass('is-open');
    this.effortCurrentEl?.setAttribute('aria-expanded', 'true');
    this.effortSlider?.update();
    this.positionEffortPopover();
  }

  /** Keeps the popover inside the chat panel when the sidebar is narrow. */
  private positionEffortPopover(): void {
    const popover = this.effortOptionsEl;
    if (!popover) return;

    popover.setCssProps({ translate: '0px 0px' });
    const host = this.container.closest<HTMLElement>('.claudian-plus-container') ?? this.container;
    const hostRect = host?.getBoundingClientRect?.();
    const rect = popover.getBoundingClientRect?.();
    if (!hostRect || !rect || hostRect.width === 0 || rect.width === 0) return;

    const shift = computePopoverShift(
      { left: rect.left, right: rect.right },
      { left: hostRect.left, right: hostRect.right },
    );
    popover.setCssProps({ translate: `${Math.round(shift)}px 0px` });
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.removeClass('is-open');
    this.effortGearsEl?.removeClass('is-open');
    this.budgetGearsEl?.removeClass('is-open');
    this.effortCurrentEl?.setAttribute('aria-expanded', 'false');
  }

  toggle() {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  private setupGlobalListeners() {
    this.documentClickListener = (e: MouseEvent) => {
      if (!this.isOpen) return;
      const target = e.target as Node | null;
      if (target && !this.container.contains(target)) {
        this.close();
      }
    };
    const doc = this.container.ownerDocument ?? activeDocument;
    doc.addEventListener?.('click', this.documentClickListener);

    this.containerKeyListener = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !this.isOpen) return;
      e.stopPropagation?.();
      this.close();
      this.effortCurrentEl?.focus?.();
    };
    this.container.addEventListener('keydown', this.containerKeyListener as EventListener);
  }

  destroy() {
    const doc = this.container.ownerDocument ?? activeDocument;
    if (this.documentClickListener) {
      doc.removeEventListener?.('click', this.documentClickListener);
      this.documentClickListener = null;
    }
    if (this.containerKeyListener) {
      this.container.removeEventListener('keydown', this.containerKeyListener as EventListener);
      this.containerKeyListener = null;
    }
    this.effortSlider?.destroy();
    this.effortSlider = null;
    this.effortPopoverObserver?.disconnect();
    this.effortPopoverObserver = null;
  }

  private render() {
    // The slider owns document listeners and the popover observer, and the lazily
    // created element references outlive the nodes they point at.
    this.effortSlider?.destroy();
    this.effortSlider = null;
    this.effortCurrentEl = null;
    this.effortOptionsEl = null;
    this.effortPopoverObserver?.disconnect();
    this.effortPopoverObserver = null;

    this.container.empty();

    // Effort level renders inline next to the model name; the old "Effort:" label
    // and its control chrome are gone.
    this.effortEl = this.container.createDiv({ cls: 'claudian-plus-thinking-effort' });
    this.effortGearsEl = this.effortEl.createDiv({ cls: 'claudian-plus-thinking-gears' });

    // Legacy budget selector (for custom models)
    this.budgetEl = this.container.createDiv({ cls: 'claudian-plus-thinking-budget' });
    const budgetLabel = this.budgetEl.createSpan({ cls: 'claudian-plus-thinking-label-text' });
    budgetLabel.setText('Thinking:');
    this.budgetGearsEl = this.budgetEl.createDiv({
      cls: 'claudian-plus-thinking-gears claudian-plus-thinking-gears--budget',
    });

    this.updateDisplay();
  }

  private renderEffortControl() {
    if (!this.effortGearsEl) return;

    const settings = this.callbacks.getSettings();
    const uiConfig = this.callbacks.getUIConfig();
    const options = normalizeReasoningOptions(uiConfig.getReasoningOptions(settings.model, settings));
    const currentInfo = options.find(e => e.value === settings.effortLevel);

    // Providers that expose no reasoning levels (OpenCode today) would otherwise
    // render an empty "Default" track that cannot do anything.
    if (options.length === 0) {
      this.effortEl?.addClass('claudian-plus-hidden');
      return;
    }
    this.effortEl?.removeClass('claudian-plus-hidden');

    if (!this.effortCurrentEl) {
      this.effortCurrentEl = this.effortGearsEl.createDiv({
        cls: 'claudian-plus-thinking-current',
        attr: {
          role: 'button',
          tabindex: '0',
          'aria-haspopup': 'true',
          'aria-expanded': 'false',
        },
      });
      const toggleFromKeyboard = (e: KeyboardEvent) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault?.();
        e.stopPropagation?.();
        this.toggle();
      };
      this.effortCurrentEl.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        this.toggle();
      });
      this.effortCurrentEl.addEventListener('keydown', toggleFromKeyboard as EventListener);
    }

    this.effortCurrentEl.setText(currentInfo?.label || options[0]?.label || 'High');
    this.effortCurrentEl.toggleClass('is-ultra', settings.effortLevel?.toLowerCase() === 'ultra');
    this.effortCurrentEl.setAttribute('aria-expanded', this.isOpen ? 'true' : 'false');

    if (!this.effortOptionsEl) {
      this.effortOptionsEl = this.effortGearsEl.createDiv({
        cls: 'claudian-plus-thinking-options claudian-plus-thinking-options--effort',
      });
      this.effortSlider = createEffortSlider(this.effortOptionsEl, {
        read: () => {
          const currentSettings = this.callbacks.getSettings();
          return {
            options: this.callbacks.getUIConfig().getReasoningOptions(
              currentSettings.model,
              currentSettings,
            ),
            value: currentSettings.effortLevel,
          };
        },
        onCommit: (value) => {
          runToolbarAction(async () => {
            try {
              await this.callbacks.onEffortLevelChange(value);
            } catch (error) {
              this.effortSlider?.cancelPending();
              throw error;
            }
            this.updateDisplay();
          }, 'Failed to change effort level');
        },
      });

      if (typeof ResizeObserver === 'function') {
        this.effortPopoverObserver = new ResizeObserver(() => {
          if (this.isOpen) {
            this.positionEffortPopover();
          }
        });
        this.effortPopoverObserver.observe(this.container);
      }
    }

    this.effortSlider?.update();
    if (this.isOpen) {
      this.positionEffortPopover();
    }
  }

  private renderBudgetGears() {
    if (!this.budgetGearsEl) return;
    this.budgetGearsEl.empty();
    if (this.isOpen) {
      this.budgetGearsEl.addClass('is-open');
    }

    const currentBudget = this.callbacks.getSettings().thinkingBudget;
    const uiConfig = this.callbacks.getUIConfig();
    const settings = this.callbacks.getSettings();
    const model = settings.model;
    const options: ProviderReasoningOption[] = uiConfig.getReasoningOptions(model, settings);
    const currentBudgetInfo = options.find(b => b.value === currentBudget);

    const currentEl = this.budgetGearsEl.createDiv({ cls: 'claudian-plus-thinking-current' });
    currentEl.setText(currentBudgetInfo?.label || options[0]?.label || 'Off');
    currentEl.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      this.toggle();
    });

    const optionsEl = this.budgetGearsEl.createDiv({ cls: 'claudian-plus-thinking-options' });

    for (const budget of [...options].reverse()) {
      const gearEl = optionsEl.createDiv({ cls: 'claudian-plus-thinking-gear' });
      gearEl.setText(budget.label);
      const tokens = budget.tokens ?? 0;
      gearEl.setAttribute('title', tokens > 0 ? `${tokens.toLocaleString()} tokens` : 'Disabled');

      if (budget.value === currentBudget) {
        gearEl.addClass('selected');
      }

      gearEl.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        this.close();
        runToolbarAction(async () => {
          await this.callbacks.onThinkingBudgetChange(budget.value);
          this.updateDisplay();
        }, 'Failed to change thinking budget');
      });
    }
  }

  updateDisplay() {
    const capabilities = this.callbacks.getCapabilities();
    if (capabilities.reasoningControl === 'none') {
      this.effortEl?.addClass('claudian-plus-hidden');
      this.budgetEl?.addClass('claudian-plus-hidden');
      return;
    }

    const settings = this.callbacks.getSettings();
    const model = settings.model;
    const uiConfig = this.callbacks.getUIConfig();
    const options = uiConfig.getReasoningOptions(model, settings);
    const defaultValue = uiConfig.getDefaultReasoningValue(model, settings);
    const shouldHide = options.length === 0
      || (options.length === 1 && options[0]?.value === defaultValue);

    if (shouldHide) {
      this.effortEl?.addClass('claudian-plus-hidden');
      this.budgetEl?.addClass('claudian-plus-hidden');
      return;
    }

    const adaptive = uiConfig.isAdaptiveReasoningModel(model, settings);

    if (this.effortEl) {
      this.effortEl.toggleClass('claudian-plus-hidden', !adaptive);
    }
    if (this.budgetEl) {
      this.budgetEl.toggleClass('claudian-plus-hidden', adaptive);
    }

    if (adaptive) {
      this.renderEffortControl();
    } else {
      this.renderBudgetGears();
    }
  }
}

const SANDBOX_ORDER: SandboxMode[] = ['read', 'workspace', 'full'];

const SANDBOX_GLYPHS: Record<SandboxMode, PermissionGlyph> = {
  read: 'read-only',
  workspace: 'workspace-write',
  full: 'full-access',
};

/**
 * Sandbox selector: the current mode as an icon and a label, opening the three
 * DSH permission presets. Plan mode keeps the old label-only treatment because
 * it is an approval mode, not a sandbox.
 */
export class PermissionToggle {
  private container: HTMLElement;
  private buttonEl: HTMLElement | null = null;
  private iconEl: HTMLElement | null = null;
  private labelEl: HTMLElement | null = null;
  private menuEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;
  private visible = true;
  private documentClickListener: ((event: MouseEvent) => void) | null = null;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-permission-toggle' });
    this.render();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.updateDisplay();
  }

  private render() {
    this.container.empty();

    this.buttonEl = this.container.createDiv({
      cls: 'claudian-plus-permission-button',
      attr: {
        role: 'button',
        tabindex: '0',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
      },
    });
    this.iconEl = this.buttonEl.createSpan({ cls: 'claudian-plus-permission-icon' });
    this.labelEl = this.buttonEl.createSpan({ cls: 'claudian-plus-permission-label' });
    const chevron = this.buttonEl.createSpan({ cls: 'claudian-plus-permission-chevron' });
    setIcon(chevron, 'chevron-down');

    this.buttonEl.addEventListener('click', (event: MouseEvent) => {
      event.stopPropagation();
      this.toggleMenu();
    });
    this.buttonEl.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.toggleMenu();
      } else if (event.key === 'Escape') {
        this.closeMenu();
      }
    });

    this.updateDisplay();
  }

  private getToggleConfig(): ProviderPermissionModeToggleConfig | null {
    const uiConfig = this.callbacks.getUIConfig();
    return uiConfig.getPermissionModeToggle?.() ?? null;
  }

  private currentMode(): SandboxMode {
    return resolveSandboxMode(this.callbacks.getSettings());
  }

  private labelFor(mode: SandboxMode): string {
    if (mode === 'read') return t('chat.permission.sandbox.read');
    if (mode === 'workspace') return t('chat.permission.sandbox.workspace');
    return t('chat.permission.sandbox.full');
  }

  updateDisplay() {
    if (!this.buttonEl || !this.iconEl || !this.labelEl) return;

    const toggleConfig = this.getToggleConfig();
    const selectable = this.visible && toggleConfig !== null;
    this.container.toggleClass('claudian-plus-hidden', !selectable);
    if (!selectable) {
      this.closeMenu();
      return;
    }

    const settings = this.callbacks.getSettings();
    const capabilities = this.callbacks.getCapabilities();
    const planValue = toggleConfig.planValue;
    const inPlan = Boolean(planValue) && capabilities.supportsPlanMode && settings.permissionMode === planValue;
    const mode = this.currentMode();

    this.iconEl.empty();
    createPermissionIcon(this.iconEl, SANDBOX_GLYPHS[mode]);
    this.labelEl.setText(inPlan ? (toggleConfig.planLabel ?? 'PLAN') : this.labelFor(mode));
    this.container.toggleClass('plan-active', inPlan);
    this.container.toggleClass('is-full', mode === 'full');
    this.buttonEl.setAttribute('aria-expanded', this.menuEl ? 'true' : 'false');
  }

  private toggleMenu(): void {
    if (!this.visible || !this.getToggleConfig() || !this.callbacks.onSandboxModeChange) return;
    if (this.menuEl) {
      this.closeMenu();
      return;
    }
    this.renderMenu();
  }

  private renderMenu(): void {
    if (!this.buttonEl) return;

    const menu = this.container.createDiv({
      cls: 'claudian-plus-permission-menu',
      attr: { role: 'menu', 'aria-label': t('chat.permission.sandbox.title') },
    });
    menu.addEventListener('click', (event: MouseEvent) => event.stopPropagation());

    const current = this.currentMode();
    for (const mode of SANDBOX_ORDER) {
      const option = menu.createDiv({
        cls: 'claudian-plus-permission-option',
        attr: {
          role: 'menuitemradio',
          'aria-checked': String(mode === current),
          'data-sandbox-mode': mode,
        },
      });
      const icon = option.createSpan({ cls: 'claudian-plus-permission-option-icon' });
      createPermissionIcon(icon, SANDBOX_GLYPHS[mode]);
      option.createSpan({ cls: 'claudian-plus-permission-option-label', text: this.labelFor(mode) });
      if (mode === current) {
        const check = option.createSpan({ cls: 'claudian-plus-permission-option-check' });
        setIcon(check, 'check');
      }
      option.addEventListener('click', () => {
        runToolbarAction(() => this.select(mode), 'Failed to change permission mode');
      });
    }

    this.menuEl = menu;
    this.container.addClass('is-open');
    this.buttonEl.setAttribute('aria-expanded', 'true');
    this.addOutsideClickListener();
  }

  private async select(mode: SandboxMode): Promise<void> {
    this.closeMenu();
    if (!this.callbacks.onSandboxModeChange) return;
    await this.callbacks.onSandboxModeChange(mode);
    this.updateDisplay();
  }

  private closeMenu(): void {
    this.menuEl?.remove();
    this.menuEl = null;
    this.container.removeClass('is-open');
    this.buttonEl?.setAttribute('aria-expanded', 'false');
    this.removeOutsideClickListener();
  }

  private addOutsideClickListener(): void {
    if (this.documentClickListener) return;
    const doc = this.container.ownerDocument ?? activeDocument;
    this.documentClickListener = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && this.container.contains(target)) return;
      this.closeMenu();
    };
    doc.addEventListener?.('click', this.documentClickListener);
  }

  private removeOutsideClickListener(): void {
    if (!this.documentClickListener) return;
    const doc = this.container.ownerDocument ?? activeDocument;
    doc.removeEventListener?.('click', this.documentClickListener);
    this.documentClickListener = null;
  }

  destroy(): void {
    this.closeMenu();
  }
}

export class ServiceTierToggle {
  private container: HTMLElement;
  private buttonEl: HTMLElement | null = null;
  private iconEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-service-tier-toggle' });
    this.render();
  }

  private render() {
    this.container.empty();

    this.buttonEl = this.container.createDiv({ cls: 'claudian-plus-service-tier-button' });
    this.iconEl = this.buttonEl.createSpan({ cls: 'claudian-plus-service-tier-icon' });
    setIcon(this.iconEl, 'zap');

    this.updateDisplay();

    this.buttonEl.addEventListener('click', () => {
      runToolbarAction(() => this.toggle(), 'Failed to change service tier');
    });
  }

  private getToggleConfig(): ProviderServiceTierToggleConfig | null {
    const uiConfig = this.callbacks.getUIConfig();
    return uiConfig.getServiceTierToggle?.(this.callbacks.getSettings()) ?? null;
  }

  updateDisplay() {
    if (!this.buttonEl || !this.iconEl) return;

    const toggleConfig = this.getToggleConfig();
    if (!toggleConfig) {
      this.container.addClass('claudian-plus-hidden');
      return;
    }

    this.container.removeClass('claudian-plus-hidden');
    const current = this.callbacks.getSettings().serviceTier;
    const isActive = current === toggleConfig.activeValue;
    if (isActive) {
      this.buttonEl.addClass('active');
    } else {
      this.buttonEl.removeClass('active');
    }

    this.container.setAttribute('title', 'Toggle on/off fast mode');
  }

  private async toggle() {
    const toggleConfig = this.getToggleConfig();
    if (!toggleConfig) return;

    const current = this.callbacks.getSettings().serviceTier;
    const next = current === toggleConfig.activeValue
      ? toggleConfig.inactiveValue
      : toggleConfig.activeValue;
    await this.callbacks.onServiceTierChange(next);
    this.updateDisplay();
  }
}

export type AddExternalContextResult =
  | { success: true; normalizedPath: string }
  | { success: false; error: string };

/** Shows the count badge when more than one item is active. */
function updateCountBadge(badgeEl: HTMLElement, count: number): void {
  if (count > 1) {
    badgeEl.setText(String(count));
    badgeEl.addClass('visible');
  } else {
    badgeEl.removeClass('visible');
  }
}

export class ExternalContextSelector {
  private container: HTMLElement;
  private iconEl: HTMLElement | null = null;
  private badgeEl: HTMLElement | null = null;
  private dropdownEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;
  /**
   * Current external context paths. May contain:
   * - Persistent paths only (new sessions via clearExternalContexts)
   * - Restored session paths (loaded sessions via setExternalContexts)
   * - Mixed paths during active sessions
   */
  private externalContextPaths: string[] = [];
  /** Paths that persist across all sessions (stored in settings). */
  private persistentPaths: Set<string> = new Set();
  private onChangeCallback: ((paths: string[]) => void) | null = null;
  private onPersistenceChangeCallback: ((paths: string[]) => void) | null = null;
  /** Invalidates native picker results after a conversation context reset. */
  private contextGeneration = 0;
  private destroyed = false;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-external-context-selector' });
    this.render();
  }

  setOnChange(callback: (paths: string[]) => void): void {
    this.onChangeCallback = callback;
  }

  setOnPersistenceChange(callback: (paths: string[]) => void): void {
    this.onPersistenceChangeCallback = callback;
  }

  getExternalContexts(): string[] {
    return [...this.externalContextPaths];
  }

  getPersistentPaths(): string[] {
    return [...this.persistentPaths];
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.contextGeneration += 1;
    this.onChangeCallback = null;
    this.onPersistenceChangeCallback = null;
  }

  setPersistentPaths(paths: string[]): void {
    if (this.destroyed) return;
    this.contextGeneration += 1;
    // Validate paths - remove non-existent directories
    const validPaths = filterValidPaths(paths);
    const invalidPaths = paths.filter(p => !validPaths.includes(p));

    this.persistentPaths = new Set(validPaths);
    // Merge persistent paths into external context paths
    this.mergePersistentPaths();
    this.updateDisplay();
    this.renderDropdown();

    // If invalid paths were removed, notify user and save updated list
    if (invalidPaths.length > 0) {
      const pathNames = invalidPaths.map(p => this.shortenPath(p)).join(', ');
      feedbackBus.info('external-context.removed-invalid', `Removed ${invalidPaths.length} invalid external context path(s): ${pathNames}`);
      this.onPersistenceChangeCallback?.([...this.persistentPaths]);
    }
  }

  togglePersistence(path: string): void {
    if (this.destroyed) return;
    if (this.persistentPaths.has(path)) {
      this.persistentPaths.delete(path);
    } else {
      // Validate path still exists before persisting
      if (!isValidDirectoryPath(path)) {
        feedbackBus.blocked('external-context.missing-dir', `Cannot persist "${this.shortenPath(path)}" - directory no longer exists`);
        return;
      }
      this.persistentPaths.add(path);
    }
    this.onPersistenceChangeCallback?.([...this.persistentPaths]);
    this.renderDropdown();
  }

  private mergePersistentPaths(): void {
    const pathSet = new Set(this.externalContextPaths);
    for (const path of this.persistentPaths) {
      pathSet.add(path);
    }
    this.externalContextPaths = [...pathSet];
  }

  /**
   * Restore exact external context paths from a saved conversation.
   * Does NOT merge with persistent paths - preserves the session's historical state.
   * Use clearExternalContexts() for new sessions to start with current persistent paths.
   */
  setExternalContexts(paths: string[]): void {
    if (this.destroyed) return;
    this.contextGeneration += 1;
    this.externalContextPaths = [...paths];
    this.updateDisplay();
    this.renderDropdown();
  }

  /**
   * Remove a path from external contexts (and persistent paths if applicable).
   * Exposed for testing the remove button behavior.
   */
  removePath(pathStr: string): void {
    if (this.destroyed) return;
    this.contextGeneration += 1;
    this.externalContextPaths = this.externalContextPaths.filter(p => p !== pathStr);
    // Also remove from persistent paths if it was persistent
    if (this.persistentPaths.has(pathStr)) {
      this.persistentPaths.delete(pathStr);
      this.onPersistenceChangeCallback?.([...this.persistentPaths]);
    }
    this.onChangeCallback?.(this.externalContextPaths);
    this.updateDisplay();
    this.renderDropdown();
  }

  /**
   * Add an external context path programmatically (e.g., from /add-dir command).
   * Validates the path and handles duplicates/conflicts.
   * @param pathInput - Path string (supports ~/ expansion)
   * @returns Result with success status and normalized path, or error message on failure
   */
  addExternalContext(pathInput: string): AddExternalContextResult {
    if (this.destroyed) {
      return { success: false, error: 'External context selector is no longer active.' };
    }
    const trimmed = pathInput?.trim();
    if (!trimmed) {
      return { success: false, error: 'No path provided. Usage: /add-dir /absolute/path' };
    }

    // Strip surrounding quotes if present (e.g., "/path/with spaces")
    let cleanPath = trimmed;
    if ((cleanPath.startsWith('"') && cleanPath.endsWith('"')) ||
        (cleanPath.startsWith("'") && cleanPath.endsWith("'"))) {
      cleanPath = cleanPath.slice(1, -1);
    }

    // Expand home directory and normalize path
    const expandedPath = expandHomePath(cleanPath);
    const normalizedPath = normalizePathForFilesystem(expandedPath);

    if (!path.isAbsolute(normalizedPath)) {
      return { success: false, error: 'Path must be absolute. Usage: /add-dir /absolute/path' };
    }

    // Validate path exists and is a directory with specific error messages
    const validation = validateDirectoryPath(normalizedPath);
    if (!validation.valid) {
      return { success: false, error: `${validation.error}: ${pathInput}` };
    }

    // Check for duplicate (normalized comparison for cross-platform support)
    if (isDuplicatePath(normalizedPath, this.externalContextPaths)) {
      return { success: false, error: 'This folder is already added as an external context.' };
    }

    // Check for nested/overlapping paths
    const conflict = findConflictingPath(normalizedPath, this.externalContextPaths);
    if (conflict) {
      return { success: false, error: this.formatConflictMessage(normalizedPath, conflict) };
    }

    // Add the path
    this.contextGeneration += 1;
    this.externalContextPaths = [...this.externalContextPaths, normalizedPath];
    this.onChangeCallback?.(this.externalContextPaths);
    this.updateDisplay();
    this.renderDropdown();

    return { success: true, normalizedPath };
  }

  /**
   * Clear session-only external context paths (call on new conversation).
   * Uses persistent paths from settings if provided, otherwise falls back to local cache.
   * Validates paths before using them (silently filters invalid during session init).
   */
  clearExternalContexts(persistentPathsFromSettings?: string[]): void {
    if (this.destroyed) return;
    this.contextGeneration += 1;
    // Use settings value if provided (most up-to-date), otherwise use local cache
    if (persistentPathsFromSettings) {
      // Validate paths - silently filter during session initialization (not user action)
      const validPaths = filterValidPaths(persistentPathsFromSettings);
      this.persistentPaths = new Set(validPaths);
    }
    this.externalContextPaths = [...this.persistentPaths];
    this.updateDisplay();
    this.renderDropdown();
  }

  private render() {
    this.container.empty();

    const iconWrapper = this.container.createDiv({ cls: 'claudian-plus-external-context-icon-wrapper' });

    this.iconEl = iconWrapper.createDiv({ cls: 'claudian-plus-external-context-icon' });
    setIcon(this.iconEl, 'folder');

    this.badgeEl = iconWrapper.createDiv({ cls: 'claudian-plus-external-context-badge' });

    this.updateDisplay();

    // Click to open native folder picker
    iconWrapper.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.openFolderPicker();
    });

    this.dropdownEl = this.container.createDiv({ cls: 'claudian-plus-external-context-dropdown' });
    this.renderDropdown();
  }

  private async openFolderPicker() {
    if (this.destroyed) return;
    const contextGeneration = this.contextGeneration;
    try {
      // Access Electron's dialog through remote
      // eslint-disable-next-line @typescript-eslint/no-require-imports -- Electron remote is exposed only at runtime in Obsidian's renderer.
      const { remote } = require('electron') as { remote?: ElectronRemoteApi };
      if (!remote) {
        throw new Error('Electron remote API is unavailable');
      }
      const result = await remote.dialog.showOpenDialog({
        properties: ['openDirectory'],
        title: 'Select External Context',
      });

      if (this.destroyed || contextGeneration !== this.contextGeneration) {
        return;
      }
      if (!result.canceled && result.filePaths.length > 0) {
        const selectedPath = result.filePaths[0];

        // Check for duplicate (normalized comparison for cross-platform support)
        if (isDuplicatePath(selectedPath, this.externalContextPaths)) {
          feedbackBus.info('external-context.duplicate', 'This folder is already added as an external context.');
          return;
        }

        // Check for nested/overlapping paths
        const conflict = findConflictingPath(selectedPath, this.externalContextPaths);
        if (conflict) {
          feedbackBus.info('external-context.conflict', this.formatConflictMessage(selectedPath, conflict));
          return;
        }

        this.contextGeneration += 1;
        this.externalContextPaths = [...this.externalContextPaths, selectedPath];
        this.onChangeCallback?.(this.externalContextPaths);
        this.updateDisplay();
        this.renderDropdown();
      }
    } catch {
      if (this.destroyed || contextGeneration !== this.contextGeneration) return;
      feedbackBus.blocked('external-context.picker.failed', 'Unable to open folder picker.');
    }
  }

  /** Formats a conflict error message for display. */
  private formatConflictMessage(newPath: string, conflict: { path: string; type: 'parent' | 'child' }): string {
    const shortNew = this.shortenPath(newPath);
    const shortExisting = this.shortenPath(conflict.path);
    return conflict.type === 'parent'
      ? `Cannot add "${shortNew}" - it's inside existing path "${shortExisting}"`
      : `Cannot add "${shortNew}" - it contains existing path "${shortExisting}"`;
  }

  private renderDropdown() {
    if (!this.dropdownEl) return;

    this.dropdownEl.empty();

    // Header
    const headerEl = this.dropdownEl.createDiv({ cls: 'claudian-plus-external-context-header' });
    headerEl.setText('External contexts');

    // Path list
    const listEl = this.dropdownEl.createDiv({ cls: 'claudian-plus-external-context-list' });

    if (this.externalContextPaths.length === 0) {
      const emptyEl = listEl.createDiv({ cls: 'claudian-plus-external-context-empty' });
      emptyEl.setText('Click folder icon to add');
    } else {
      for (const pathStr of this.externalContextPaths) {
        const itemEl = listEl.createDiv({ cls: 'claudian-plus-external-context-item' });

        const pathTextEl = itemEl.createSpan({ cls: 'claudian-plus-external-context-text' });
        // Show shortened path for display
        const displayPath = this.shortenPath(pathStr);
        pathTextEl.setText(displayPath);
        pathTextEl.setAttribute('title', pathStr);

        // Lock toggle button
        const isPersistent = this.persistentPaths.has(pathStr);
        const lockBtn = itemEl.createSpan({ cls: 'claudian-plus-external-context-lock' });
        if (isPersistent) {
          lockBtn.addClass('locked');
        }
        setIcon(lockBtn, isPersistent ? 'lock' : 'unlock');
        lockBtn.setAttribute('title', isPersistent ? 'Persistent (click to make session-only)' : 'Session-only (click to persist)');
        lockBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.togglePersistence(pathStr);
        });

        const removeBtn = itemEl.createSpan({ cls: 'claudian-plus-external-context-remove' });
        setIcon(removeBtn, 'x');
        removeBtn.setAttribute('title', 'Remove path');
        removeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.removePath(pathStr);
        });
      }
    }
  }

  /** Shorten path for display (replace home dir with ~) */
  private shortenPath(fullPath: string): string {
    try {
      const homeDir = os.homedir();
      const normalize = (value: string) => value.replace(/\\/g, '/');
      const normalizedFull = normalize(fullPath);
      const normalizedHome = normalize(homeDir);
      const compareFull = process.platform === 'win32'
        ? normalizedFull.toLowerCase()
        : normalizedFull;
      const compareHome = process.platform === 'win32'
        ? normalizedHome.toLowerCase()
        : normalizedHome;
      if (compareFull.startsWith(compareHome)) {
        // Use normalized path length and normalize the result for consistent display
        const remainder = normalizedFull.slice(normalizedHome.length);
        return '~' + remainder;
      }
    } catch {
      // Fall through to return full path
    }
    return fullPath;
  }

  updateDisplay() {
    if (!this.iconEl || !this.badgeEl) return;

    const count = this.externalContextPaths.length;

    if (count > 0) {
      this.iconEl.addClass('active');
      this.iconEl.setAttribute('title', `${count} external context${count > 1 ? 's' : ''} (click to add more)`);

      // Show badge only when more than 1 path
      updateCountBadge(this.badgeEl, count);
    } else {
      this.iconEl.removeClass('active');
      this.iconEl.setAttribute('title', 'Add external contexts (click)');
      this.badgeEl.removeClass('visible');
    }
  }
}

export class McpServerSelector {
  private container: HTMLElement;
  private iconEl: HTMLElement | null = null;
  private badgeEl: HTMLElement | null = null;
  private dropdownEl: HTMLElement | null = null;
  private mcpManager: McpServerManager | null = null;
  private enabledServers: Set<string> = new Set();
  private onChangeCallback: ((enabled: Set<string>) => void) | null = null;
  private visible = true;

  constructor(parentEl: HTMLElement) {
    this.container = parentEl.createDiv({ cls: 'claudian-plus-mcp-selector' });
    this.render();
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    if (!visible) {
      this.container.addClass('claudian-plus-hidden');
    } else {
      this.updateDisplay();
    }
  }

  setMcpManager(manager: McpServerManager | null): void {
    this.mcpManager = manager;
    if (!manager && this.enabledServers.size > 0) {
      this.enabledServers.clear();
      this.onChangeCallback?.(this.enabledServers);
    }
    this.pruneEnabledServers();
    this.updateDisplay();
    this.renderDropdown();
    this.ensureManagerLoaded(manager);
  }

  setOnChange(callback: (enabled: Set<string>) => void): void {
    this.onChangeCallback = callback;
  }

  getEnabledServers(): Set<string> {
    return new Set(this.enabledServers);
  }

  addMentionedServers(names: Set<string>): void {
    let changed = false;
    for (const name of names) {
      if (!this.enabledServers.has(name)) {
        this.enabledServers.add(name);
        changed = true;
      }
    }
    if (changed) {
      this.updateDisplay();
      this.renderDropdown();
    }
  }

  clearEnabled(): void {
    this.enabledServers.clear();
    this.updateDisplay();
    this.renderDropdown();
  }

  setEnabledServers(names: string[]): void {
    this.enabledServers = new Set(names);
    this.pruneEnabledServers();
    this.updateDisplay();
    this.renderDropdown();
  }

  private pruneEnabledServers(): void {
    if (!this.mcpManager) return;
    if (this.mcpManager.isLoaded?.() === false) return;
    const activeNames = new Set(this.mcpManager.getServers().filter((s) => s.enabled).map((s) => s.name));
    let changed = false;
    for (const name of this.enabledServers) {
      if (!activeNames.has(name)) {
        this.enabledServers.delete(name);
        changed = true;
      }
    }
    if (changed) {
      this.onChangeCallback?.(this.enabledServers);
    }
  }

  private ensureManagerLoaded(manager: McpServerManager | null): void {
    if (!manager || manager.isLoaded?.() !== false) return;

    const load = manager.ensureLoaded?.();
    if (load === undefined) return;

    void load.then(() => {
      if (this.mcpManager !== manager) return;
      this.updateDisplay();
      this.renderDropdown();
    }).catch(() => {
      // Keep the selector hidden when its configuration cannot be loaded.
    });
  }

  private render() {
    this.container.empty();

    const iconWrapper = this.container.createDiv({ cls: 'claudian-plus-mcp-selector-icon-wrapper' });

    this.iconEl = iconWrapper.createDiv({ cls: 'claudian-plus-mcp-selector-icon' });
    appendMcpIcon(this.iconEl);

    this.badgeEl = iconWrapper.createDiv({ cls: 'claudian-plus-mcp-selector-badge' });

    this.updateDisplay();

    this.dropdownEl = this.container.createDiv({ cls: 'claudian-plus-mcp-selector-dropdown' });
    this.renderDropdown();

    // Re-render dropdown content on hover (CSS handles visibility)
    this.container.addEventListener('mouseenter', () => {
      const load = this.mcpManager?.ensureLoaded?.();
      if (load) {
        void load.then(() => {
          this.updateDisplay();
          this.renderDropdown();
        }).catch(() => {
          // Keep the selector usable with its last known state when config loading fails.
        });
      } else {
        this.renderDropdown();
      }
    });
  }

  private renderDropdown() {
    if (!this.dropdownEl) return;
    this.pruneEnabledServers();
    this.dropdownEl.empty();

    // Header
    const headerEl = this.dropdownEl.createDiv({ cls: 'claudian-plus-mcp-selector-header' });
    headerEl.setText('Mcp servers');

    // Server list
    const listEl = this.dropdownEl.createDiv({ cls: 'claudian-plus-mcp-selector-list' });

    const allServers = this.mcpManager?.getServers() || [];
    const servers = allServers.filter(s => s.enabled);

    if (servers.length === 0) {
      const emptyEl = listEl.createDiv({ cls: 'claudian-plus-mcp-selector-empty' });
      emptyEl.setText(allServers.length === 0 ? 'No MCP servers configured' : 'All MCP servers disabled');
      return;
    }

    for (const server of servers) {
      this.renderServerItem(listEl, server);
    }
  }

  private renderServerItem(listEl: HTMLElement, server: ManagedMcpServer) {
    const itemEl = listEl.createDiv({ cls: 'claudian-plus-mcp-selector-item' });
    itemEl.dataset.serverName = server.name;

    const isEnabled = this.enabledServers.has(server.name);
    if (isEnabled) {
      itemEl.addClass('enabled');
    }

    // Checkbox
    const checkEl = itemEl.createDiv({ cls: 'claudian-plus-mcp-selector-check' });
    if (isEnabled) {
      appendCheckIcon(checkEl);
    }

    // Info
    const infoEl = itemEl.createDiv({ cls: 'claudian-plus-mcp-selector-item-info' });

    const nameEl = infoEl.createSpan({ cls: 'claudian-plus-mcp-selector-item-name' });
    nameEl.setText(server.name);

    // Badges
    if (server.contextSaving) {
      const csEl = infoEl.createSpan({ cls: 'claudian-plus-mcp-selector-cs-badge' });
      csEl.setText('@');
      csEl.setAttribute('title', 'Context-saving: can also enable via @' + server.name);
    }

    // Click to toggle (use mousedown for more reliable capture)
    itemEl.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.toggleServer(server.name, itemEl);
    });
  }

  private toggleServer(name: string, itemEl: HTMLElement) {
    if (this.enabledServers.has(name)) {
      this.enabledServers.delete(name);
    } else {
      this.enabledServers.add(name);
    }

    // Update item visually in-place (immediate feedback)
    const isEnabled = this.enabledServers.has(name);
    const checkEl = itemEl.querySelector<HTMLElement>('.claudian-plus-mcp-selector-check');

    if (isEnabled) {
      itemEl.addClass('enabled');
      if (checkEl) appendCheckIcon(checkEl);
    } else {
      itemEl.removeClass('enabled');
      if (checkEl) checkEl.empty();
    }

    this.updateDisplay();
    this.onChangeCallback?.(this.enabledServers);
  }

  updateDisplay() {
    this.pruneEnabledServers();
    if (!this.iconEl || !this.badgeEl) return;

    const count = this.enabledServers.size;
    const hasServers = (this.mcpManager?.getServers().length || 0) > 0;

    // Show/hide container based on whether there are servers and visibility
    if (!hasServers || !this.visible) {
      this.container.addClass('claudian-plus-hidden');
      return;
    }
    this.container.removeClass('claudian-plus-hidden');

    if (count > 0) {
      this.iconEl.addClass('active');
      this.iconEl.setAttribute('title', `${count} MCP server${count > 1 ? 's' : ''} enabled (click to manage)`);

      // Show badge only when more than 1
      updateCountBadge(this.badgeEl, count);
    } else {
      this.iconEl.removeClass('active');
      this.iconEl.setAttribute('title', 'Mcp servers (click to enable)');
      this.badgeEl.removeClass('visible');
    }
  }
}

/** Context capacities offered by the toolbar selector, in tokens. */
export const CONTEXT_CAPACITY_OPTIONS = [300_000, 600_000, 1_000_000] as const;

export interface ContextUsageMeterCallbacks {
  /** Persists the chosen capacity for the active model; `null` clears the pin. */
  onContextWindowChange: (tokens: number | null) => Promise<void>;
  /** Window currently in effect, so the menu can mark the active entry. */
  getContextWindow: () => number;
  /** Whether the active model carries a user-pinned window. */
  hasOverride?: () => boolean;
}

export class ContextUsageMeter {
  private container: HTMLElement;
  private buttonEl: HTMLElement | null = null;
  private menuEl: HTMLElement | null = null;
  private cardEl: HTMLElement | null = null;
  private latestUsage: UsageInfo | null = null;
  private fillPath: SVGPathElement | null = null;
  private percentEl: HTMLElement | null = null;
  private circumference: number = 0;
  private callbacks: ContextUsageMeterCallbacks | null;
  private selectable = true;
  private hasUsage = false;
  private documentClickListener: ((event: MouseEvent) => void) | null = null;

  constructor(parentEl: HTMLElement, callbacks?: ContextUsageMeterCallbacks) {
    this.callbacks = callbacks ?? null;
    this.selectable = this.callbacks !== null;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-context-meter' });
    this.render();
    if (!this.selectable) {
      this.container.addClass('is-read-only');
    }
    // Initially hidden
    this.container.addClass('claudian-plus-hidden');
  }

  setVisible(visible: boolean): void {
    this.container.toggleClass('claudian-plus-hidden', !visible);
  }

  /**
   * Turns the ring into a plain read-only gauge for models whose window is not
   * user-tunable (the GPT family), so the selector never offers a no-op choice.
   */
  setSelectable(selectable: boolean): void {
    this.selectable = selectable && this.callbacks !== null;
    this.container.toggleClass('is-read-only', !this.selectable);
    if (!this.selectable) {
      this.closeMenu();
    }
    if (this.buttonEl) {
      if (this.selectable) {
        this.buttonEl.setAttribute('role', 'button');
        this.buttonEl.setAttribute('tabindex', '0');
      } else {
        this.buttonEl.removeAttribute('role');
        this.buttonEl.removeAttribute('tabindex');
      }
    }
    // Re-evaluate visibility: a read-only gauge with no usage must not linger.
    this.setVisibilityState(this.hasUsage);
  }

  private render() {
    const size = 16;
    const strokeWidth = 2;
    const radius = (size - strokeWidth) / 2;
    const cx = size / 2;
    const cy = size / 2;

    // 240° arc: from 150° to 390° (upper-left through bottom to upper-right)
    const startAngle = 150;
    const endAngle = 390;
    const arcDegrees = endAngle - startAngle;
    const arcRadians = (arcDegrees * Math.PI) / 180;
    this.circumference = radius * arcRadians;

    const startRad = (startAngle * Math.PI) / 180;
    const endRad = (endAngle * Math.PI) / 180;
    const x1 = cx + radius * Math.cos(startRad);
    const y1 = cy + radius * Math.sin(startRad);
    const x2 = cx + radius * Math.cos(endRad);
    const y2 = cy + radius * Math.sin(endRad);

    this.buttonEl = this.container.createDiv({
      cls: 'claudian-plus-context-meter-button',
      attr: {
        role: 'button',
        tabindex: '0',
        'aria-haspopup': 'menu',
        'aria-expanded': 'false',
        'aria-label': t('chat.contextCapacity.label'),
      },
    });
    this.buttonEl.addEventListener('click', (event: MouseEvent) => {
      event.stopPropagation();
      this.toggleMenu();
    });
    this.buttonEl.addEventListener('keydown', (event: KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        this.toggleMenu();
      } else if (event.key === 'Escape') {
        this.closeMenu();
      }
    });

    const gaugeEl = this.buttonEl.createDiv({ cls: 'claudian-plus-context-meter-gauge' });
    const svg = gaugeEl.createSvg('svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', `0 0 ${size} ${size}`);

    const pathData = `M ${x1} ${y1} A ${radius} ${radius} 0 1 1 ${x2} ${y2}`;
    const backgroundPath = svg.createSvg('path');
    backgroundPath.classList.add('claudian-plus-meter-bg');
    backgroundPath.setAttribute('d', pathData);
    backgroundPath.setAttribute('fill', 'none');
    backgroundPath.setAttribute('stroke-width', String(strokeWidth));
    backgroundPath.setAttribute('stroke-linecap', 'round');

    const fillPath = svg.createSvg('path');
    fillPath.classList.add('claudian-plus-meter-fill');
    fillPath.setAttribute('d', pathData);
    fillPath.setAttribute('fill', 'none');
    fillPath.setAttribute('stroke-width', String(strokeWidth));
    fillPath.setAttribute('stroke-linecap', 'round');
    fillPath.setAttribute('stroke-dasharray', String(this.circumference));
    fillPath.setAttribute('stroke-dashoffset', String(this.circumference));

    svg.appendChild(backgroundPath);
    svg.appendChild(fillPath);
    gaugeEl.appendChild(svg);
    this.fillPath = fillPath;

    this.percentEl = this.buttonEl.createSpan({ cls: 'claudian-plus-context-meter-percent' });
  }

  private toggleMenu(): void {
    if (!this.selectable) {
      return;
    }
    if (this.menuEl) {
      this.closeMenu();
      return;
    }
    this.renderMenu();
  }

  private closeMenu(): void {
    this.menuEl?.remove();
    this.menuEl = null;
    this.container.removeClass('is-open');
    this.buttonEl?.setAttribute('aria-expanded', 'false');
    this.removeOutsideClickListener();
  }

  /**
   * The menu is a popover, so a click anywhere else must dismiss it. The model
   * selector works the same way; without this the menu stayed open until the
   * trigger was clicked again.
   */
  private addOutsideClickListener(): void {
    if (this.documentClickListener) {
      return;
    }
    const doc = this.container.ownerDocument ?? activeDocument;
    this.documentClickListener = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (target && this.container.contains(target)) {
        return;
      }
      this.closeMenu();
    };
    doc.addEventListener?.('click', this.documentClickListener);
  }

  private removeOutsideClickListener(): void {
    if (!this.documentClickListener) {
      return;
    }
    const doc = this.container.ownerDocument ?? activeDocument;
    doc.removeEventListener?.('click', this.documentClickListener);
    this.documentClickListener = null;
  }

  destroy(): void {
    this.closeMenu();
  }

  private renderMenu(): void {
    if (!this.buttonEl || !this.callbacks || !this.selectable) {
      return;
    }

    this.closeMenu();
    const menu = this.container.createDiv({
      cls: 'claudian-plus-context-meter-menu',
      attr: { role: 'menu', 'aria-label': t('chat.contextCapacity.title') },
    });
    menu.addEventListener('click', (event: MouseEvent) => event.stopPropagation());

    this.renderUsageInto(menu);
    menu.createDiv({ cls: 'claudian-plus-context-card-divider' });

    const activeWindow = this.callbacks.getContextWindow();
    const isPinned = this.callbacks.hasOverride?.() ?? false;
    const pinnedIndex = isPinned ? CONTEXT_CAPACITY_OPTIONS.indexOf(activeWindow as 300_000 | 600_000 | 1_000_000) : -1;
    const activeIndex = pinnedIndex >= 0 ? pinnedIndex + 1 : 0;

    const capacitySection = menu.createDiv({ cls: 'claudian-plus-context-capacity' });
    const capacityHead = capacitySection.createDiv({ cls: 'claudian-plus-context-capacity-head' });
    capacityHead.createSpan({
      cls: 'claudian-plus-context-capacity-label',
      text: t('chat.contextCapacity.title'),
      attr: { title: t('chat.contextCapacity.hint') },
    });
    capacityHead.createSpan({
      cls: 'claudian-plus-context-capacity-value',
      text: this.capacityLabel(activeIndex),
      attr: activeIndex === 0 ? { title: t('chat.contextCapacity.providerDefault') } : {},
    });

    const choices: Array<{ label: string; title?: string; tokens: number | null }> = [
      {
        label: t('chat.contextCapacity.default'),
        title: t('chat.contextCapacity.providerDefault'),
        tokens: null,
      },
      ...CONTEXT_CAPACITY_OPTIONS.map((tokens) => ({
        label: formatContextCapacity(tokens),
        tokens,
      })),
    ];

    const segmented = capacitySection.createDiv({
      cls: 'claudian-plus-context-capacity-segmented',
      attr: {
        role: 'radiogroup',
        'aria-label': t('chat.contextCapacity.title'),
        'aria-description': t('chat.contextCapacity.hint'),
      },
    });

    const optionButtons: HTMLButtonElement[] = [];
    choices.forEach((choice, index) => {
      const isSelected = index === activeIndex;
      const optionBtn = segmented.createEl('button', {
        cls: isSelected
          ? 'claudian-plus-context-capacity-option is-active'
          : 'claudian-plus-context-capacity-option',
        text: choice.label,
        attr: {
          type: 'button',
          role: 'radio',
          'aria-checked': String(isSelected),
          tabindex: isSelected ? '0' : '-1',
          'data-capacity-index': String(index),
          ...(choice.title ? { title: choice.title } : {}),
        },
      });
      optionBtn.addEventListener('click', (event: MouseEvent) => {
        event.stopPropagation();
        void this.selectCapacity(choice.tokens);
      });
      optionBtn.addEventListener('keydown', (event: KeyboardEvent) => {
        let nextIndex: number | null = null;
        if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
          nextIndex = (index + 1) % choices.length;
        } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
          nextIndex = (index - 1 + choices.length) % choices.length;
        } else if (event.key === 'Home') {
          nextIndex = 0;
        } else if (event.key === 'End') {
          nextIndex = choices.length - 1;
        } else if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          this.closeMenu();
          this.buttonEl?.focus?.();
          return;
        }

        if (nextIndex !== null) {
          event.preventDefault();
          event.stopPropagation();
          optionButtons[nextIndex]?.focus?.();
          void this.selectCapacity(choices[nextIndex].tokens);
        }
      });
      optionButtons.push(optionBtn);
    });

    this.menuEl = menu;
    this.container.addClass('is-open');
    this.buttonEl?.setAttribute('aria-expanded', 'true');
    this.addOutsideClickListener();
  }

  /** Position 0 is the provider's own window; 1..N are the presets. */
  private capacityLabel(index: number): string {
    if (index <= 0) {
      return t('chat.contextCapacity.default');
    }
    const tokens = CONTEXT_CAPACITY_OPTIONS[index - 1];
    return tokens ? formatContextCapacity(tokens) : t('chat.contextCapacity.default');
  }

  private async selectCapacity(tokens: number | null): Promise<void> {
    this.closeMenu();
    if (!this.callbacks) {
      return;
    }
    try {
      await this.callbacks.onContextWindowChange(tokens);
    } catch {
      feedbackBus.retryable('contextCapacity.save.failed', t('chat.contextCapacity.saveFailed'), () => { void this.callbacks?.onContextWindowChange(tokens); });
    }
  }

  /**
   * The window shown in the card, which must match the capacity slider next to
   * it. The provider can report its own window, but the selector reads the one
   * the UI resolves, so display defers to that and the two never disagree.
   */
  private displayWindow(usage: UsageInfo): number {
    const selected = this.callbacks?.getContextWindow?.() ?? 0;
    return selected > 0 ? selected : usage.contextWindow;
  }

  update(usage: UsageInfo | null): void {
    this.latestUsage = usage;
    // The ring doubles as the capacity selector, so it stays mounted even with
    // no usage yet (providers such as dsh never report token counts). Only the
    // gauge is blanked; the menu remains reachable.
    if (!usage || usage.contextTokens <= 0) {
      this.hasUsage = false;
      this.setVisibilityState(false);
      this.renderEmptyGauge();
      return;
    }
    this.hasUsage = true;
    this.setVisibilityState(true);
    const window = this.displayWindow(usage);
    const percent = window > 0 ? Math.min(100, Math.max(0, Math.round((usage.contextTokens / window) * 100))) : usage.percentage;
    const fillLength = (percent / 100) * this.circumference;
    if (this.fillPath) {
      this.fillPath.setAttribute('stroke-dashoffset', String(this.circumference - fillLength));
    }

    if (this.percentEl) {
      this.percentEl.setText(`${percent}%`);
    }

    // Toggle warning class for > 80%
    if (percent > 80) {
      this.container.addClass('warning');
    } else {
      this.container.removeClass('warning');
    }

    // Set tooltip with detailed usage
  }

  /**
   * Usage block at the top of the capacity popover: what is in the window, then
   * the capacity choices underneath. Providers that never report token counts
   * (dsh) get an explanation instead of a blank bar.
   */
  private renderUsageInto(parent: HTMLElement): void {
    const usage = this.latestUsage;
    const block = parent.createDiv({ cls: 'claudian-plus-context-card' });

    if (!usage || usage.contextTokens <= 0) {
      block.createDiv({
        cls: 'claudian-plus-context-card-unavailable',
        text: t('chat.contextUsage.unavailable'),
      });
      return;
    }

    const used = usage.contextTokens;
    const limit = this.displayWindow(usage);
    const free = Math.max(0, limit - used);
    const percent = limit > 0 ? Math.min(100, Math.max(0, Math.round((used / limit) * 100))) : 0;

    const head = block.createDiv({ cls: 'claudian-plus-context-card-head' });
    const title = head.createSpan({ cls: 'claudian-plus-context-card-title' });
    title.appendText(`${t('chat.contextUsage.title')} `);
    title.createSpan({ cls: 'claudian-plus-context-card-percent', text: `${percent}%` });
    head.createSpan({
      cls: 'claudian-plus-context-card-amount',
      text: `~${this.formatCompactTokens(used)} / ${this.formatCompactTokens(limit)}`,
    });

    const bar = block.createDiv({ cls: 'claudian-plus-context-card-bar' });
    bar.createDiv({ cls: 'claudian-plus-context-card-bar-used' })
      .setCssProps({ width: `${percent}%` });

    this.appendCardRow(block, 'used', t('chat.contextUsage.used'), `~${this.formatCompactTokens(used)}`);
    this.appendCardRow(block, 'free', t('chat.contextUsage.free'), `~${this.formatCompactTokens(free)}`);

    if (percent > 80) {
      block.createDiv({ cls: 'claudian-plus-context-card-hint', text: t('chat.contextUsage.nearLimit') });
    }
  }

  private appendCardRow(parent: HTMLElement, tone: 'used' | 'free', label: string, value: string): void {
    const row = parent.createDiv({ cls: 'claudian-plus-context-card-row' });
    row.createSpan({ cls: `claudian-plus-context-card-dot is-${tone}` });
    row.createSpan({ cls: 'claudian-plus-context-card-label', text: label });
    row.createSpan({ cls: 'claudian-plus-context-card-value', text: value });
  }

  /** `~656K` / `1M` — the same shape the card header uses. */
  private formatCompactTokens(tokens: number): string {
    if (tokens >= 1_000_000) {
      const millions = tokens / 1_000_000;
      return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
    }
    if (tokens >= 1000) {
      return `${Math.round(tokens / 1000)}K`;
    }
    return String(tokens);
  }

  /**
   * A selectable meter is always reachable so the capacity can be chosen before
   * the first turn. A read-only one is a pure gauge: with nothing to show, it
   * stays hidden.
   */
  private setVisibilityState(hasUsage: boolean): void {
    const visible = hasUsage || this.selectable;
    this.container.toggleClass('claudian-plus-hidden', !visible);
  }

  private renderEmptyGauge(): void {
    if (this.fillPath) {
      this.fillPath.setAttribute('stroke-dashoffset', String(this.circumference));
    }
    this.percentEl?.setText('');
    this.container.removeClass('warning');
  }
}

function formatContextCapacity(tokens: number): string {
  return tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${tokens / 1000}K`;
}

export class InterruptButton {
  private container: HTMLElement;
  private buttonEl: HTMLElement | null = null;
  private callbacks: ToolbarCallbacks;
  private visible = false;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-interrupt-btn-wrapper claudian-plus-hidden' });
    this.render();
  }

  private render() {
    this.container.empty();
    const tooltip = t('chat.interrupt.tooltip') || 'Stop generation (Esc)';
    this.buttonEl = this.container.createEl('button', {
      cls: 'claudian-plus-interrupt-btn',
      attr: {
        type: 'button',
        'aria-label': tooltip,
        title: tooltip,
      },
    });

    const svg = this.buttonEl.createSvg('svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '18');
    svg.setAttribute('height', '18');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    svg.addClass('claudian-plus-interrupt-icon');

    const rect = svg.createSvg('rect');
    rect.setAttribute('x', '4.5');
    rect.setAttribute('y', '4.5');
    rect.setAttribute('width', '15');
    rect.setAttribute('height', '15');
    rect.setAttribute('rx', '4');
    rect.setAttribute('ry', '4');

    this.buttonEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.callbacks.onInterrupt?.();
    });
  }

  updateDisplay(isStreaming?: boolean): void {
    const streaming = isStreaming ?? this.callbacks.isStreaming?.() ?? false;
    this.visible = streaming;
    this.container.toggleClass('claudian-plus-hidden', !streaming);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.container.toggleClass('claudian-plus-hidden', !visible);
  }

  destroy(): void {
    this.container.remove();
  }
}

export function createInputToolbar(
  parentEl: HTMLElement,
  callbacks: ToolbarCallbacks
): {
  modelSelector: ModelSelector;
  modeSelector: ModeSelector;
  thinkingBudgetSelector: ThinkingBudgetSelector;
  contextUsageMeter: ContextUsageMeter | null;
  externalContextSelector: ExternalContextSelector;
  mcpServerSelector: McpServerSelector;
  permissionToggle: PermissionToggle;
  serviceTierToggle: ServiceTierToggle;
  interruptButton: InterruptButton;
} {
  const modelSelector = new ModelSelector(parentEl, callbacks);
  const thinkingBudgetSelector = new ThinkingBudgetSelector(parentEl, callbacks);
  modelSelector.onOpen(() => thinkingBudgetSelector.close());
  thinkingBudgetSelector.onOpen(() => modelSelector.close());
  const serviceTierToggle = new ServiceTierToggle(parentEl, callbacks);
  const contextUsageMeter = new ContextUsageMeter(parentEl, callbacks.onContextWindowChange
    ? {
      getContextWindow: () => {
        const settings = callbacks.getSettings();
        const uiConfig = callbacks.getUIConfig();
        return uiConfig.getContextWindowSize(
          settings.model,
          resolveContextLimitBag(settings.customContextLimits),
          settings,
        );
      },
      onContextWindowChange: callbacks.onContextWindowChange,
      hasOverride: () => {
        const settings = callbacks.getSettings();
        const uiConfig = callbacks.getUIConfig();
        const limits = resolveContextLimitBag(settings.customContextLimits);
        if (!limits) {
          return false;
        }
        return uiConfig.hasContextWindowOverride
          ? uiConfig.hasContextWindowOverride(settings.model, limits)
          : typeof limits[settings.model] === 'number';
      },
    }
    : undefined);
  const externalContextSelector = new ExternalContextSelector(parentEl, callbacks);
  const mcpServerSelector = new McpServerSelector(parentEl);
  const permissionToggle = new PermissionToggle(parentEl, callbacks);
  const modeSelector = new ModeSelector(parentEl, callbacks);
  const interruptButton = new InterruptButton(parentEl, callbacks);

  return {
    modelSelector,
    modeSelector,
    thinkingBudgetSelector,
    serviceTierToggle,
    contextUsageMeter,
    externalContextSelector,
    mcpServerSelector,
    permissionToggle,
    interruptButton,
  };
}
