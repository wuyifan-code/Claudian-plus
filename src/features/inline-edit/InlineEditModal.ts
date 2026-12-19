import { type App, type Editor, type MarkdownView, Modal, setIcon } from 'obsidian';

import { t } from '../../i18n/i18n';
import {
  cancelScheduledAnimationFrame,
  scheduleAnimationFrame,
  type ScheduledAnimationFrame,
} from '../../utils/animationFrame';
import type { EditorSelectionContext } from '../../utils/editor';
import { buildPartialReplacement, groupDiffHunks, type InlineEditDiffSegment } from './diffHunks';
import { InlineEditContextExtractor } from './InlineEditContextExtractor';
import type { InlineEditService } from './InlineEditService';
import type { InlineEditResult, InlineEditStatus } from './types';

export interface InlineEditModelOption {
  value: string;
  label: string;
  group?: string;
}

export interface InlineEditModalOptions {
  app: App;
  editor: Editor;
  view: MarkdownView;
  service: InlineEditService;
  context?: EditorSelectionContext;
  modelOptions?: InlineEditModelOption[];
  initialModel?: string;
  onModelChange?: (model: string) => void;
}

export class InlineEditModal extends Modal {
  private editor: Editor;
  private view: MarkdownView;
  private service: InlineEditService;
  private context: EditorSelectionContext;
  private modelOptions: InlineEditModelOption[];
  private selectedModel: string | undefined;
  private onModelChange?: (model: string) => void;
  private status: InlineEditStatus = 'idle';
  private currentResult: InlineEditResult | null = null;
  private diffSegments: InlineEditDiffSegment[] = [];
  private acceptedHunkIds = new Set<string>();
  private abortController: AbortController | null = null;

  private inputEl: HTMLTextAreaElement | null = null;
  private diffContainerEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private acceptBtn: HTMLButtonElement | null = null;
  private generateBtn: HTMLButtonElement | null = null;
  private pendingDiffFrame: ScheduledAnimationFrame | null = null;

  constructor(options: InlineEditModalOptions) {
    super(options.app);
    this.editor = options.editor;
    this.view = options.view;
    this.service = options.service;
    this.context = options.context ?? InlineEditContextExtractor.extract(options.editor, options.view);
    this.modelOptions = options.modelOptions ?? [];
    const hasInitialModel = Boolean(
      options.initialModel && this.modelOptions.some((opt) => opt.value === options.initialModel),
    );
    this.selectedModel = hasInitialModel
      ? options.initialModel
      : (this.modelOptions[0]?.value ?? options.initialModel);
    this.onModelChange = options.onModelChange;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass('claudian-plus-inline-edit-modal');

    // Header
    const headerEl = contentEl.createDiv({ cls: 'claudian-plus-inline-edit-header' });
    const titleRow = headerEl.createDiv({ cls: 'claudian-plus-inline-edit-title-row' });
    const iconEl = titleRow.createSpan({ cls: 'claudian-plus-inline-edit-icon' });
    setIcon(iconEl, 'sparkles');
    titleRow.createEl('h4', {
      text: t('inlineEdit.title'),
      cls: 'claudian-plus-inline-edit-title',
    });

    const closeBtn = titleRow.createEl('button', {
      cls: 'claudian-plus-inline-edit-close-btn',
      attr: { 'aria-label': t('inlineEdit.closeAria'), type: 'button' },
    });
    setIcon(closeBtn, 'x');
    closeBtn.addEventListener('click', () => this.rejectAndClose());

    // Context badge + optional model selector row
    const metaRow = headerEl.createDiv({ cls: 'claudian-plus-inline-edit-meta-row' });
    const contextBadge = metaRow.createDiv({ cls: 'claudian-plus-inline-edit-context-badge' });
    if (this.context.mode === 'selection') {
      contextBadge.setText(t('inlineEdit.selectedLines', { count: String(this.context.lineCount ?? 1) }));
    } else {
      contextBadge.setText(t('inlineEdit.cursorInsertion'));
    }

    if (this.modelOptions.length > 0) {
      const modelSelect = metaRow.createEl('select', {
        cls: 'claudian-plus-inline-edit-model-select',
        attr: { 'aria-label': t('inlineEdit.modelLabel') },
      });
      for (const opt of this.modelOptions) {
        const optionEl = modelSelect.createEl('option', {
          text: opt.group ? `${opt.group}: ${opt.label}` : opt.label,
          attr: { value: opt.value },
        });
        if (opt.value === this.selectedModel) {
          optionEl.selected = true;
        }
      }
      if (this.selectedModel) {
        modelSelect.value = this.selectedModel;
      }
      modelSelect.addEventListener('change', () => {
        this.selectedModel = modelSelect.value;
        this.onModelChange?.(this.selectedModel);
      });
    }

    // Input area
    const inputWrapper = contentEl.createDiv({ cls: 'claudian-plus-inline-edit-input-wrapper' });
    this.inputEl = inputWrapper.createEl('textarea', {
      cls: 'claudian-plus-inline-edit-input',
      attr: {
        placeholder: t('inlineEdit.inputPlaceholder'),
        rows: '2',
      },
    });

    this.inputEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault?.();
        if (this.currentResult) {
          this.acceptAndApply();
        } else {
          void this.startGeneration();
        }
      } else if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault?.();
        void this.startGeneration();
      } else if (e.key === 'Escape') {
        e.preventDefault?.();
        this.rejectAndClose();
      }
    });

    // Diff preview container
    this.diffContainerEl = contentEl.createDiv({ cls: 'claudian-plus-inline-edit-diff claudian-plus-hidden' });

    // Status bar
    this.statusEl = contentEl.createDiv({ cls: 'claudian-plus-inline-edit-status' });

    // Footer actions
    const footerEl = contentEl.createDiv({ cls: 'claudian-plus-inline-edit-footer' });

    const cancelBtn = footerEl.createEl('button', {
      cls: 'claudian-plus-inline-edit-btn claudian-plus-inline-edit-cancel-btn',
      text: t('inlineEdit.cancel'),
      attr: { type: 'button' },
    });
    cancelBtn.addEventListener('click', () => this.rejectAndClose());

    this.generateBtn = footerEl.createEl('button', {
      cls: 'claudian-plus-inline-edit-btn mod-cta',
      text: t('inlineEdit.generate'),
      attr: { type: 'button' },
    });
    this.generateBtn.addEventListener('click', () => {
      void this.startGeneration();
    });

    this.acceptBtn = footerEl.createEl('button', {
      cls: 'claudian-plus-inline-edit-btn mod-cta claudian-plus-hidden',
      text: t('inlineEdit.accept'),
      attr: { type: 'button' },
    });
    this.acceptBtn.addEventListener('click', () => this.acceptAndApply());

    // Focus input on open
    window.setTimeout(() => {
      this.inputEl?.focus();
    }, 50);
  }

  private async startGeneration(): Promise<void> {
    const instruction = this.inputEl?.value.trim();
    if (!instruction) return;

    this.status = 'generating';
    this.statusEl?.setText(t('inlineEdit.generating'));
    this.generateBtn?.setAttribute('disabled', 'true');
    this.diffContainerEl?.removeClass('claudian-plus-hidden');

    this.abortController = new AbortController();

    try {
      const result = await this.service.generateEdit(
        {
          instruction,
          context: this.context,
          model: this.selectedModel,
        },
        {
          abortController: this.abortController,
          onChunk: (interim) => {
            this.currentResult = interim;
            this.scheduleDiffRender();
          },
        }
      );

      this.cancelScheduledDiffRender();
      this.status = 'previewing';
      this.currentResult = result;
      this.renderDiff(result, true);

      this.statusEl?.setText(t('inlineEdit.ready'));
      this.acceptBtn?.removeClass('claudian-plus-hidden');
      this.updateAcceptButtonLabel();
    } catch (err: unknown) {
      this.cancelScheduledDiffRender();
      if (this.abortController?.signal.aborted) return;
      this.status = 'error';
      const message = err instanceof Error ? err.message : String(err);
      this.statusEl?.setText(t('inlineEdit.error', { message }));
    } finally {
      this.generateBtn?.removeAttribute('disabled');
      this.abortController = null;
    }
  }

  private scheduleDiffRender(): void {
    if (this.pendingDiffFrame !== null) {
      return;
    }

    let completed = false;
    const flush = () => {
      completed = true;
      this.pendingDiffFrame = null;
      if (this.currentResult && !this.abortController?.signal.aborted) {
        this.renderDiff(this.currentResult, false);
      }
    };

    const ownerWindow = this.diffContainerEl?.ownerDocument?.defaultView ?? null;
    const frame = scheduleAnimationFrame(flush, ownerWindow);
    if (!completed) {
      this.pendingDiffFrame = frame;
    }
  }

  private cancelScheduledDiffRender(): void {
    if (this.pendingDiffFrame !== null) {
      cancelScheduledAnimationFrame(this.pendingDiffFrame);
      this.pendingDiffFrame = null;
    }
  }

  private renderDiff(result: InlineEditResult, interactiveHunks: boolean): void {
    if (!this.diffContainerEl) return;
    this.diffContainerEl.empty();

    const segments = groupDiffHunks(result.diffLines);
    this.diffSegments = segments;
    if (interactiveHunks) {
      this.acceptedHunkIds = new Set(
        segments.filter((seg) => seg.kind === 'hunk').map((seg) => seg.hunk.id),
      );
    }

    const diffListEl = this.diffContainerEl.createDiv({ cls: 'claudian-plus-diff-lines-list' });

    for (const segment of segments) {
      if (segment.kind === 'equal') {
        for (const text of segment.lines) {
          this.appendDiffLineRow(diffListEl, 'equal', ' ', text);
        }
        continue;
      }

      const { hunk } = segment;
      if (!interactiveHunks) {
        for (const text of hunk.deletedLines) {
          this.appendDiffLineRow(diffListEl, 'delete', '-', text);
        }
        for (const text of hunk.insertedLines) {
          this.appendDiffLineRow(diffListEl, 'insert', '+', text);
        }
        continue;
      }

      const isAccepted = this.acceptedHunkIds.has(hunk.id);
      const hunkEl = diffListEl.createDiv({
        cls: `claudian-plus-diff-hunk${isAccepted ? '' : ' is-skipped'}`,
        attr: { 'data-hunk-id': hunk.id },
      });

      const hunkHeader = hunkEl.createDiv({ cls: 'claudian-plus-diff-hunk-header' });
      hunkHeader.createSpan({
        cls: 'claudian-plus-diff-hunk-title',
        text: t('inlineEdit.hunkLabel', { index: String(hunk.index + 1) }),
      });

      const toggleBtn = hunkHeader.createEl('button', {
        cls: 'claudian-plus-diff-hunk-toggle',
        text: isAccepted ? t('inlineEdit.hunkKeep') : t('inlineEdit.hunkSkip'),
        attr: {
          type: 'button',
          'aria-pressed': String(isAccepted),
        },
      });
      toggleBtn.addEventListener('click', () => {
        const nextAccepted = !this.acceptedHunkIds.has(hunk.id);
        if (nextAccepted) {
          this.acceptedHunkIds.add(hunk.id);
        } else {
          this.acceptedHunkIds.delete(hunk.id);
        }
        hunkEl.toggleClass('is-skipped', !nextAccepted);
        toggleBtn.setText(nextAccepted ? t('inlineEdit.hunkKeep') : t('inlineEdit.hunkSkip'));
        toggleBtn.setAttribute('aria-pressed', String(nextAccepted));
        this.updateAcceptButtonLabel();
      });

      for (const text of hunk.deletedLines) {
        this.appendDiffLineRow(hunkEl, 'delete', '-', text);
      }
      for (const text of hunk.insertedLines) {
        this.appendDiffLineRow(hunkEl, 'insert', '+', text);
      }
    }
  }

  private appendDiffLineRow(
    parent: HTMLElement,
    type: 'equal' | 'delete' | 'insert',
    prefix: string,
    text: string,
  ): void {
    const row = parent.createDiv({
      cls: `claudian-plus-diff-line claudian-plus-diff-${type}`,
    });
    row.createSpan({ cls: 'claudian-plus-diff-prefix', text: prefix });
    row.createSpan({ cls: 'claudian-plus-diff-text', text: text || ' ' });
  }

  private updateAcceptButtonLabel(): void {
    if (!this.acceptBtn) return;
    const hunks = this.diffSegments.filter((seg) => seg.kind === 'hunk');
    if (hunks.length <= 1 || this.acceptedHunkIds.size === hunks.length) {
      this.acceptBtn.setText(t('inlineEdit.accept'));
      return;
    }
    this.acceptBtn.setText(t('inlineEdit.acceptPartial', {
      accepted: String(this.acceptedHunkIds.size),
      total: String(hunks.length),
    }));
  }

  acceptAndApply(): void {
    if (!this.currentResult) {
      this.close();
      return;
    }

    const hasHunks = this.diffSegments.some((seg) => seg.kind === 'hunk');
    const replacement = hasHunks
      ? buildPartialReplacement(this.diffSegments, this.acceptedHunkIds)
      : this.currentResult.replacementText;

    if (this.context.mode === 'selection') {
      if (this.context.selectionRange) {
        this.editor.replaceRange(
          replacement,
          this.context.selectionRange.from,
          this.context.selectionRange.to
        );
      } else {
        this.editor.replaceSelection(replacement);
      }
    } else {
      const cursor = this.editor.getCursor();
      this.editor.replaceRange(replacement, cursor);
    }

    this.status = 'accepted';
    this.close();
  }

  rejectAndClose(): void {
    this.cancelScheduledDiffRender();
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.status = 'rejected';
    this.close();
  }

  onClose(): void {
    this.cancelScheduledDiffRender();
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    this.contentEl.empty();
  }
}
