import { t } from '../../../../i18n/i18n';
import type { ToolbarCallbacks } from './types';

export class SendButton {
  private container: HTMLElement;
  private buttonEl: HTMLButtonElement | null = null;
  private callbacks: ToolbarCallbacks;

  constructor(parentEl: HTMLElement, callbacks: ToolbarCallbacks) {
    this.callbacks = callbacks;
    this.container = parentEl.createDiv({ cls: 'claudian-plus-send-btn-wrapper claudian-plus-hidden' });
    this.render();
  }

  private render(): void {
    this.container.empty();
    const tooltip = t('chat.input.sendTooltip');
    const ariaLabel = t('chat.input.send');
    this.buttonEl = this.container.createEl('button', {
      cls: 'claudian-plus-send-btn',
      attr: {
        type: 'button',
        'aria-label': ariaLabel,
        title: tooltip,
      },
    });

    const svg = this.buttonEl.createSvg('svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.addClass('claudian-plus-send-icon');

    const plane = svg.createSvg('polygon');
    plane.setAttribute('points', '22 2 15 22 11 13 2 9 22 2');

    const crease = svg.createSvg('line');
    crease.setAttribute('x1', '22');
    crease.setAttribute('y1', '2');
    crease.setAttribute('x2', '11');
    crease.setAttribute('y2', '13');

    this.buttonEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!this.isReady() || (this.callbacks.isStreaming?.() ?? false)) return;
      this.callbacks.onSend?.();
    });

    this.updateDisplay();
  }

  private isReady(): boolean {
    if (typeof this.callbacks.onSend !== 'function') return false;
    return this.callbacks.canSend ? this.callbacks.canSend() : true;
  }

  updateDisplay(isStreaming?: boolean): void {
    const streaming = isStreaming ?? this.callbacks.isStreaming?.() ?? false;
    const hasHandler = typeof this.callbacks.onSend === 'function';
    const visible = hasHandler && !streaming;
    this.container.toggleClass('claudian-plus-hidden', !visible);

    if (!this.buttonEl) return;
    const ready = visible && this.isReady();
    this.buttonEl.toggleClass('is-ready', ready);
    this.buttonEl.disabled = !ready;
    this.buttonEl.setAttribute('aria-disabled', String(!ready));
  }

  destroy(): void {
    this.container.remove();
  }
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
    svg.setAttribute('width', '14');
    svg.setAttribute('height', '14');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.addClass('claudian-plus-interrupt-icon');

    const rect = svg.createSvg('rect');
    rect.setAttribute('x', '5');
    rect.setAttribute('y', '5');
    rect.setAttribute('width', '14');
    rect.setAttribute('height', '14');
    rect.setAttribute('rx', '2.5');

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
