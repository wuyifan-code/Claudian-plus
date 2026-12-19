import { setIcon } from 'obsidian';

import { t } from '../../../../i18n/i18n';

interface SessionConfigRowEntry {
  rowEl: HTMLElement;
  controlEl: HTMLElement;
}

function isElementHidden(el: HTMLElement): boolean {
  return el.hasClass('claudian-plus-hidden') || el.style?.display === 'none';
}

function isControlElVisible(controlEl: HTMLElement): boolean {
  const widgetEl = controlEl.children[0] as HTMLElement | undefined;
  if (!widgetEl) {
    return false;
  }
  if (isElementHidden(widgetEl)) {
    return false;
  }
  if (widgetEl.children.length > 0 && widgetEl.hasClass('claudian-plus-thinking-selector')) {
    return Array.from(widgetEl.children).some(child => !isElementHidden(child as HTMLElement));
  }
  return true;
}

/**
 * Progressive-disclosure popover hosting lower-frequency session options
 * (mode toggle, service tier, external directories, and MCP servers) off
 * the primary toolbar row while high-frequency controls stay inline.
 */
export class SessionConfigPopover {
  private container: HTMLElement;
  private buttonEl: HTMLButtonElement | null = null;
  private badgeEl: HTMLElement | null = null;
  private panelEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private rows: SessionConfigRowEntry[] = [];
  private isOpen = false;
  private onOpenCallback: (() => void) | null = null;
  private documentClickListener: ((event: MouseEvent) => void) | null = null;
  private documentKeyListener: ((event: KeyboardEvent) => void) | null = null;

  constructor(parentEl: HTMLElement) {
    this.container = parentEl.createDiv({ cls: 'claudian-plus-session-config' });
    this.render();
    this.setupGlobalListeners();
  }

  onOpen(cb: () => void): void {
    this.onOpenCallback = cb;
  }

  isOpenState(): boolean {
    return this.isOpen;
  }

  open(): void {
    if (this.isOpen) return;
    this.syncRowVisibility();
    this.isOpen = true;
    this.onOpenCallback?.();
    this.container.addClass('is-open');
    this.panelEl?.addClass('is-open');
    this.panelEl?.removeClass('claudian-plus-hidden');
    this.buttonEl?.setAttribute('aria-expanded', 'true');
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.container.removeClass('is-open');
    this.panelEl?.removeClass('is-open');
    this.panelEl?.addClass('claudian-plus-hidden');
    this.buttonEl?.setAttribute('aria-expanded', 'false');
  }

  toggle(): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open();
    }
  }

  createRow(label: string): { rowEl: HTMLElement; controlEl: HTMLElement } {
    const host = this.bodyEl ?? this.container;
    const rowEl = host.createDiv({ cls: 'claudian-plus-session-config-row' });
    rowEl.createSpan({ cls: 'claudian-plus-session-config-row-label', text: label });
    const controlEl = rowEl.createDiv({ cls: 'claudian-plus-session-config-row-control' });
    this.rows.push({ rowEl, controlEl });
    return { rowEl, controlEl };
  }

  syncRowVisibility(): void {
    let anyVisible = false;
    for (const { rowEl, controlEl } of this.rows) {
      const visible = isControlElVisible(controlEl);
      rowEl.toggleClass('claudian-plus-hidden', !visible);
      if (visible) {
        anyVisible = true;
      }
    }
    this.container.toggleClass('claudian-plus-hidden', !anyVisible);
    if (!anyVisible) {
      this.close();
    }
  }

  updateSummary(activeCount: number, hasIndicator = activeCount > 0): void {
    const safeCount = Math.max(0, activeCount);
    const active = hasIndicator || safeCount > 0;
    this.buttonEl?.toggleClass('is-active', active);

    if (this.badgeEl) {
      if (safeCount > 0) {
        this.badgeEl.setText(String(safeCount));
        this.badgeEl.removeClass('claudian-plus-hidden');
      } else {
        this.badgeEl.setText('');
        this.badgeEl.addClass('claudian-plus-hidden');
      }
    }

    const baseLabel = t('chat.toolbar.sessionConfig');
    const title = safeCount > 0
      ? `${baseLabel} (${t('chat.toolbar.sessionConfigActive', { count: String(safeCount) })})`
      : baseLabel;
    this.buttonEl?.setAttribute('title', title);
    this.buttonEl?.setAttribute('aria-label', title);
  }

  destroy(): void {
    this.close();
    const doc = this.container.ownerDocument ?? activeDocument;
    if (this.documentClickListener) {
      doc.removeEventListener?.('click', this.documentClickListener);
      this.documentClickListener = null;
    }
    if (this.documentKeyListener) {
      doc.removeEventListener?.('keydown', this.documentKeyListener);
      this.documentKeyListener = null;
    }
    this.rows = [];
    this.container.remove();
  }

  private render(): void {
    this.container.empty();
    const label = t('chat.toolbar.sessionConfig');

    this.buttonEl = this.container.createEl('button', {
      cls: 'claudian-plus-session-config-btn',
      attr: {
        type: 'button',
        'aria-haspopup': 'dialog',
        'aria-expanded': 'false',
        'aria-label': label,
        title: label,
      },
    });
    const iconEl = this.buttonEl.createSpan({ cls: 'claudian-plus-session-config-icon' });
    setIcon(iconEl, 'plus');
    this.badgeEl = this.buttonEl.createSpan({ cls: 'claudian-plus-session-config-badge claudian-plus-hidden' });

    this.buttonEl.addEventListener('click', (event: MouseEvent) => {
      event.stopPropagation();
      this.toggle();
    });

    this.panelEl = this.container.createDiv({
      cls: 'claudian-plus-session-config-panel claudian-plus-hidden',
      attr: {
        role: 'dialog',
        'aria-label': t('chat.toolbar.sessionConfigTitle'),
      },
    });
    this.panelEl.addEventListener('click', (event: MouseEvent) => {
      event.stopPropagation();
    });

    this.bodyEl = this.panelEl.createDiv({ cls: 'claudian-plus-session-config-body' });
  }

  private setupGlobalListeners(): void {
    const doc = this.container.ownerDocument ?? activeDocument;

    this.documentClickListener = (event: MouseEvent) => {
      if (!this.isOpen) return;
      const target = event.target as Node | null;
      if (target && !this.container.contains(target)) {
        this.close();
      }
    };
    doc.addEventListener?.('click', this.documentClickListener);

    this.documentKeyListener = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !this.isOpen) return;
      event.stopPropagation?.();
      this.close();
      this.buttonEl?.focus?.();
    };
    doc.addEventListener?.('keydown', this.documentKeyListener);
  }
}
