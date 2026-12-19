import { normalizeReasoningOptions, orderReasoningOptions } from '../../../../core/providers/reasoning';
import type { ProviderReasoningOption } from '../../../../core/providers/types';
import { t } from '../../../../i18n/i18n';
import { getSignalBarHeightPercent, getSignalBarState } from '../effortBars';
import { createEffortSlider, type EffortSlider } from '../EffortSlider';
import { computePopoverShift } from '../popoverPlacement';
import { runToolbarAction, type ToolbarCallbacks } from './types';

export class ThinkingBudgetSelector {
  private container: HTMLElement;
  private effortEl: HTMLElement | null = null;
  private effortGearsEl: HTMLElement | null = null;
  private effortBarsBtnEl: HTMLButtonElement | null = null;
  private effortCurrentEl: HTMLElement | null = null;
  private effortOptionsEl: HTMLElement | null = null;
  private effortSlider: EffortSlider | null = null;
  private effortPendingValue: string | null = null;
  private effortBarsSignature = '';
  private effortMiniBars: HTMLElement[] = [];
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
    this.effortBarsBtnEl = null;
    this.effortCurrentEl = null;
    this.effortOptionsEl = null;
    this.effortBarsSignature = '';
    this.effortMiniBars = [];
    this.effortPendingValue = null;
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

  private renderEffortControl(syncSlider = true) {
    if (!this.effortGearsEl) return;

    const settings = this.callbacks.getSettings();
    const uiConfig = this.callbacks.getUIConfig();
    const options = normalizeReasoningOptions(
      orderReasoningOptions(uiConfig.getReasoningOptions(settings.model, settings)),
    );

    // Providers that expose no reasoning levels (OpenCode today) would otherwise
    // render an empty "Default" track that cannot do anything.
    if (options.length === 0) {
      this.effortEl?.addClass('claudian-plus-hidden');
      return;
    }
    this.effortEl?.removeClass('claudian-plus-hidden');

    const activeValue = this.effortPendingValue ?? settings.effortLevel;
    const rawIndex = options.findIndex(e => e.value === activeValue);
    const currentIndex = rawIndex === -1 ? 0 : rawIndex;
    const currentInfo = options[currentIndex];
    const barState = getSignalBarState(options, currentIndex);

    if (!this.effortBarsBtnEl) {
      this.effortBarsBtnEl = this.effortGearsEl.createEl('button', {
        cls: 'claudian-plus-thinking-bars-btn',
        attr: {
          type: 'button',
        },
      });
      this.effortBarsBtnEl.addEventListener('click', (e) => {
        e?.stopPropagation?.();
        const latestSettings = this.callbacks.getSettings();
        const latestOptions = normalizeReasoningOptions(
          orderReasoningOptions(this.callbacks.getUIConfig().getReasoningOptions(latestSettings.model, latestSettings)),
        );
        if (latestOptions.length <= 1) {
          return;
        }
        const latestValue = this.effortPendingValue ?? latestSettings.effortLevel;
        const found = latestOptions.findIndex(option => option.value === latestValue);
        const nextIndex = found === -1 ? 0 : (found + 1) % latestOptions.length;
        const nextOption = latestOptions[nextIndex];
        this.effortPendingValue = nextOption.value;
        this.renderEffortControl();
        runToolbarAction(async () => {
          try {
            await this.callbacks.onEffortLevelChange(nextOption.value);
          } catch (error) {
            this.effortPendingValue = null;
            this.effortSlider?.cancelPending();
            this.updateDisplay();
            throw error;
          }
          this.effortPendingValue = null;
          this.updateDisplay();
        }, 'Failed to change effort level');
      });
    }

    const barsSignature = options.map(option => option.value).join('|');
    if (barsSignature !== this.effortBarsSignature) {
      this.effortBarsSignature = barsSignature;
      this.effortBarsBtnEl.empty();
      this.effortMiniBars = [];
      for (let i = 0; i < barState.totalBars; i += 1) {
        const bar = this.effortBarsBtnEl.createSpan({ cls: 'claudian-plus-thinking-bar' });
        bar.setCssProps({
          height: `${getSignalBarHeightPercent(i, barState.totalBars)}%`,
        });
        this.effortMiniBars.push(bar);
      }
    }

    for (let i = 0; i < this.effortMiniBars.length; i += 1) {
      const isLit = i < barState.litCount;
      this.effortMiniBars[i].toggleClass('is-lit', isLit);
      this.effortMiniBars[i].toggleClass('is-apex', isLit && barState.isApex);
    }

    const effortLabel = currentInfo?.label || options[0]?.label || 'High';
    const barsAccessibleLabel = `${t('chat.effort.label')}: ${effortLabel}`;
    this.effortBarsBtnEl.setAttribute('aria-label', barsAccessibleLabel);
    this.effortBarsBtnEl.setAttribute('title', barsAccessibleLabel);
    this.effortBarsBtnEl.toggleClass('is-apex', barState.isApex);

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

    this.effortCurrentEl.setText(effortLabel);
    this.effortCurrentEl.toggleClass('is-apex', barState.isApex);
    this.effortCurrentEl.toggleClass('is-ultra', activeValue?.toLowerCase() === 'ultra');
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
            value: this.effortPendingValue ?? currentSettings.effortLevel,
          };
        },
        onCommit: (value) => {
          this.effortPendingValue = value;
          this.renderEffortControl(false);
          runToolbarAction(async () => {
            try {
              await this.callbacks.onEffortLevelChange(value);
            } catch (error) {
              this.effortPendingValue = null;
              this.effortSlider?.cancelPending();
              this.updateDisplay();
              throw error;
            }
            this.effortPendingValue = null;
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

    if (syncSlider) {
      this.effortSlider?.update();
    }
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
