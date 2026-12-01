import type { App } from 'obsidian';
import { Modal, Setting } from 'obsidian';

import type { GlobalMemoryStore } from '../../core/memory';
import { t } from '../../i18n/i18n';
import { feedbackBus } from '../../shared/feedback/FeedbackBus';

export interface GlobalMemoryModalOptions {
  store: GlobalMemoryStore;
  onSaved?: () => void;
}

/** Modal to inspect and directly edit ~/.claudian-plus/MEMORY.md inside Obsidian. */
export class GlobalMemoryModal extends Modal {
  private readonly store: GlobalMemoryStore;
  private readonly onSaved?: () => void;
  private textAreaEl: HTMLTextAreaElement | null = null;
  private isSaving = false;

  constructor(app: App, options: GlobalMemoryModalOptions) {
    super(app);
    this.store = options.store;
    this.onSaved = options.onSaved;
  }

  onOpen(): void {
    this.setTitle(t('settings.memory.modalTitle'));
    this.modalEl.addClass('claudian-plus-file-viewer-modal');

    this.contentEl.createDiv({
      cls: 'claudian-plus-file-viewer-path',
      text: this.store.getDisplayPath(),
    });

    const textarea = this.contentEl.createEl('textarea', {
      cls: 'claudian-plus-file-viewer-textarea',
      attr: {
        placeholder: t('settings.memory.modalPlaceholder'),
        'aria-label': t('settings.memory.modalTitle'),
      },
    });
    textarea.rows = 16;
    textarea.disabled = true;
    textarea.value = t('settings.memory.status.loading');
    this.textAreaEl = textarea;

    textarea.addEventListener('keydown', (event) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        void this.save();
      }
    });

    const actions = new Setting(this.contentEl);
    actions.addButton((btn) =>
      btn
        .setButtonText(t('common.cancel'))
        .onClick(() => this.close()),
    );
    actions.addButton((btn) =>
      btn
        .setButtonText(t('common.save'))
        .setCta()
        .onClick(() => {
          void this.save();
        }),
    );

    void this.loadContent();
  }

  onClose(): void {
    this.textAreaEl = null;
    this.contentEl.empty();
  }

  private async loadContent(): Promise<void> {
    try {
      const content = await this.store.loadRaw();
      if (!this.textAreaEl) return;
      this.textAreaEl.value = content;
      this.textAreaEl.disabled = false;
      this.textAreaEl.focus();
    } catch (error) {
      if (!this.textAreaEl) return;
      this.textAreaEl.value = '';
      this.textAreaEl.disabled = false;
      feedbackBus.retryable(
        'memory.loadFailed',
        t('settings.memory.status.loadFailed'),
        () => this.loadContent(),
        {
          scope: 'settings',
          detail: error instanceof Error ? error.message : String(error),
        },
      );
    }
  }

  private async save(): Promise<void> {
    if (this.isSaving || !this.textAreaEl) return;
    this.isSaving = true;
    try {
      await this.store.saveRaw(this.textAreaEl.value);
      feedbackBus.success('memory.saved', t('settings.memory.saved'), { scope: 'settings' });
      this.onSaved?.();
      this.close();
    } catch (error) {
      feedbackBus.retryable(
        'memory.saveFailed',
        t('settings.memory.saveFailed'),
        () => this.save(),
        {
          scope: 'settings',
          detail: error instanceof Error ? error.message : String(error),
        },
      );
    } finally {
      this.isSaving = false;
    }
  }
}
