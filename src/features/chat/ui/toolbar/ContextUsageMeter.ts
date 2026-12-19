import type { UsageInfo } from '../../../../core/types';
import { t } from '../../../../i18n/i18n';
import { feedbackBus } from '../../../../shared/feedback/FeedbackBus';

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

function formatContextCapacity(tokens: number): string {
  return tokens >= 1_000_000 ? `${tokens / 1_000_000}M` : `${tokens / 1000}K`;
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
      this.container.addClass('is-low');
      this.container.removeClass('warning');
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

    this.container.toggleClass('is-low', percent <= 5);

    // Toggle warning class for > 80%
    if (percent > 80) {
      this.container.addClass('warning');
    } else {
      this.container.removeClass('warning');
    }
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
