import { Platform } from 'obsidian';

import type { ClaudianPlusSettings } from '../../../core/types';
import { feedbackBus } from '../../../shared/feedback/FeedbackBus';
import type { FeatureHost } from '../../FeatureHost';
import { buildDroppedMention, extractDroppedPaths, resolveDroppedVaultItems } from '../ui/dragDrop';
import { autoResizeTextarea } from '../ui/textareaResize';
import { getTabCapabilities } from './tabProviderProjection';
import type { TabData } from './types';

function isEnterWithoutShiftOrComposition(e: KeyboardEvent): boolean {
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) {
    return false;
  }

  return true;
}

function hasPlatformSendModifier(e: KeyboardEvent): boolean {
  if (Platform.isMacOS) {
    return e.metaKey === true && !e.ctrlKey && !e.altKey;
  }

  return e.ctrlKey === true && !e.metaKey && !e.altKey;
}

function shouldSendMessageFromExplicitEnterShortcut(e: KeyboardEvent): boolean {
  return isEnterWithoutShiftOrComposition(e) && hasPlatformSendModifier(e);
}

function shouldSendMessageFromEnterKey(
  e: KeyboardEvent,
  settings: Pick<ClaudianPlusSettings, 'requireCommandOrControlEnterToSend'>,
): boolean {
  if (!isEnterWithoutShiftOrComposition(e)) {
    return false;
  }

  if (settings.requireCommandOrControlEnterToSend === true) {
    return hasPlatformSendModifier(e);
  }

  return true;
}

function isTabInputFocused(tab: TabData): boolean {
  const activeElement = tab.dom.inputEl.ownerDocument.activeElement;
  return activeElement === tab.dom.inputEl
    || (activeElement !== null
      && tab.dom.composerSession?.focusTargetEl.contains(activeElement) === true);
}

function sendTabInputMessage(
  tab: TabData,
  e: KeyboardEvent,
  options?: { requireInputFocus?: boolean },
): boolean {
  if (options?.requireInputFocus && !isTabInputFocused(tab)) {
    return false;
  }

  const inputController = tab.controllers.inputController;
  if (!inputController) {
    return false;
  }

  e.preventDefault();
  void inputController.sendMessage();
  return true;
}

export function sendTabInputMessageFromExplicitEnterShortcut(
  tab: TabData,
  e: KeyboardEvent,
  options?: { requireInputFocus?: boolean },
): boolean {
  if (!shouldSendMessageFromExplicitEnterShortcut(e)) {
    return false;
  }

  return sendTabInputMessage(tab, e, options);
}

function sendTabInputMessageFromEnterKey(
  tab: TabData,
  settings: Pick<ClaudianPlusSettings, 'requireCommandOrControlEnterToSend'>,
  e: KeyboardEvent,
): boolean {
  if (!shouldSendMessageFromEnterKey(e, settings)) {
    return false;
  }

  return sendTabInputMessage(tab, e);
}

/**
 * Wires up input event handlers for a tab.
 * Call this after controllers are initialized.
 * Stores cleanup functions in dom.eventCleanups for proper memory management.
 */
export function wireTabInputEvents(tab: TabData, plugin: FeatureHost): void {
  const { dom, ui, state, controllers } = tab;

  let wasBangBashActive = ui.bangBashModeManager?.isActive() ?? false;
  const syncBangBashSuppression = (): void => {
    const isActive = ui.bangBashModeManager?.isActive() ?? false;
    if (isActive === wasBangBashActive) return;
    wasBangBashActive = isActive;

    ui.slashCommandDropdown?.setEnabled(!isActive);
    if (isActive) {
      ui.fileContextManager?.hideMentionDropdown();
    }
  };

  const keydownHandler = (e: KeyboardEvent) => {
    if (ui.bangBashModeManager?.isActive()) {
      ui.bangBashModeManager.handleKeydown(e);
      syncBangBashSuppression();
      return;
    }

    if (getTabCapabilities(tab, plugin).supportsInstructionMode && ui.instructionModeManager?.handleTriggerKey(e)) {
      return;
    }

    if (ui.bangBashModeManager?.handleTriggerKey(e)) {
      syncBangBashSuppression();
      return;
    }

    if (getTabCapabilities(tab, plugin).supportsInstructionMode && ui.instructionModeManager?.handleKeydown(e)) {
      return;
    }

    if (sendTabInputMessageFromExplicitEnterShortcut(tab, e)) {
      return;
    }

    if (controllers.inputController?.handleResumeKeydown(e)) {
      return;
    }

    if (ui.slashCommandDropdown?.handleKeydown(e)) {
      return;
    }

    if (ui.fileContextManager?.handleMentionKeydown(e)) {
      return;
    }

    // Check !e.isComposing for IME support (Chinese, Japanese, Korean, etc.)
    if (e.key === 'Escape' && !e.isComposing && state.isStreaming) {
      e.preventDefault();
      controllers.inputController?.cancelStreaming();
      return;
    }

    if (sendTabInputMessageFromEnterKey(tab, plugin.settings, e)) {
      return;
    }
  };
  dom.inputEl.addEventListener('keydown', keydownHandler);
  dom.eventCleanups.push(() => dom.inputEl.removeEventListener('keydown', keydownHandler));

  const contentKeydownHandler = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && !e.isComposing && state.isStreaming) {
      const doc = dom.contentEl.ownerDocument ?? activeDocument;
      if (doc.querySelector('.modal-container, .suggestion-container')) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      controllers.inputController?.cancelStreaming();
      dom.inputEl.focus();
    }
  };
  dom.contentEl.addEventListener('keydown', contentKeydownHandler);
  dom.eventCleanups.push(() => dom.contentEl.removeEventListener('keydown', contentKeydownHandler));

  const inputHandler = () => {
    if (!ui.bangBashModeManager?.isActive()) {
      ui.fileContextManager?.handleInputChange();
    }
    ui.instructionModeManager?.handleInputChange();
    ui.bangBashModeManager?.handleInputChange();
    syncBangBashSuppression();
    autoResizeTextarea(dom.inputEl);
    ui.sendButton?.updateDisplay();
  };
  dom.inputEl.addEventListener('input', inputHandler);
  dom.eventCleanups.push(() => dom.inputEl.removeEventListener('input', inputHandler));

  let dragDepth = 0;
  const dropTarget = dom.inputWrapper;
  const clearDropTargetState = (): void => {
    dragDepth = 0;
    dropTarget.removeClass('claudian-plus-drop-target-active');
  };
  const dragEnterHandler = (event: DragEvent): void => {
    if (extractDroppedPaths(event.dataTransfer).length === 0) return;
    event.preventDefault();
    dragDepth += 1;
    dropTarget.addClass('claudian-plus-drop-target-active');
  };
  const dragOverHandler = (event: DragEvent): void => {
    if (extractDroppedPaths(event.dataTransfer).length === 0) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = 'copy';
  };
  const dragLeaveHandler = (): void => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropTarget.removeClass('claudian-plus-drop-target-active');
  };
  const dropHandler = (event: DragEvent): void => {
    const items = resolveDroppedVaultItems(plugin.app, extractDroppedPaths(event.dataTransfer));
    clearDropTargetState();
    if (items.length === 0) return;

    event.preventDefault();
    event.stopPropagation();
    for (const item of items) {
      if (item.kind === 'file') {
        ui.fileContextManager?.attachFilePath(item.path);
      } else {
        ui.fileContextManager?.attachFolderPath(item.path);
      }
    }

    const input = dom.inputEl;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? start;
    const mentionText = items.map(buildDroppedMention).join('');
    input.setRangeText(mentionText, start, end, 'end');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
    feedbackBus.success('vault.context.added', `Added ${items.length} vault item${items.length === 1 ? '' : 's'} to context.`);
  };

  dropTarget.addEventListener('dragenter', dragEnterHandler);
  dropTarget.addEventListener('dragover', dragOverHandler);
  dropTarget.addEventListener('dragleave', dragLeaveHandler);
  dropTarget.addEventListener('drop', dropHandler);
  dom.eventCleanups.push(() => {
    dropTarget.removeEventListener('dragenter', dragEnterHandler);
    dropTarget.removeEventListener('dragover', dragOverHandler);
    dropTarget.removeEventListener('dragleave', dragLeaveHandler);
    dropTarget.removeEventListener('drop', dropHandler);
    clearDropTargetState();
  });

  // Scroll listener for auto-scroll control (tracks position always, not just during streaming)
  const SCROLL_THRESHOLD = 20; // pixels from bottom to consider "at bottom"
  const RE_ENABLE_DELAY = 150; // ms to wait before re-enabling auto-scroll
  let reEnableTimeout: number | null = null;
  let reEnableTimeoutWindow: Window | null = null;

  const isAutoScrollAllowed = (): boolean => plugin.settings.enableAutoScroll ?? true;
  const clearReEnableTimeout = (): void => {
    if (reEnableTimeout === null) return;
    reEnableTimeoutWindow?.clearTimeout(reEnableTimeout);
    reEnableTimeout = null;
    reEnableTimeoutWindow = null;
  };

  const scrollHandler = () => {
    if (!isAutoScrollAllowed()) {
      clearReEnableTimeout();
      state.autoScrollEnabled = false;
      return;
    }

    const { scrollTop, scrollHeight, clientHeight } = dom.messagesEl;
    const isAtBottom = scrollHeight - scrollTop - clientHeight <= SCROLL_THRESHOLD;

    if (!isAtBottom) {
      // Immediately disable when user scrolls up
      clearReEnableTimeout();
      state.autoScrollEnabled = false;
    } else if (!state.autoScrollEnabled) {
      // Debounce re-enabling to avoid bounce during scroll animation
      if (reEnableTimeout === null) {
        const ownerWindow = dom.messagesEl.ownerDocument.defaultView ?? window;
        reEnableTimeoutWindow = ownerWindow;
        reEnableTimeout = ownerWindow.setTimeout(() => {
          reEnableTimeout = null;
          reEnableTimeoutWindow = null;
          if (tab.lifecycleState === 'closing' || dom.messagesEl.isConnected === false) return;
          // Re-verify position before enabling (content may have changed)
          const { scrollTop, scrollHeight, clientHeight } = dom.messagesEl;
          if (scrollHeight - scrollTop - clientHeight <= SCROLL_THRESHOLD) {
            state.autoScrollEnabled = true;
          }
        }, RE_ENABLE_DELAY);
      }
    }
  };
  dom.messagesEl.addEventListener('scroll', scrollHandler, { passive: true });
  dom.eventCleanups.push(() => {
    dom.messagesEl.removeEventListener('scroll', scrollHandler);
    clearReEnableTimeout();
  });
}
