import { TFile } from 'obsidian';

import { resolveConversationModel } from '../../../core/providers/conversationModel';
import { ProviderRegistry } from '../../../core/providers/ProviderRegistry';
import { ProviderSettingsCoordinator } from '../../../core/providers/ProviderSettingsCoordinator';
import {
  DEFAULT_CHAT_PROVIDER_ID,
  type ProviderId,
  type ProviderSubagentLifecycleAdapter,
} from '../../../core/providers/types';
import type { ChatRuntime } from '../../../core/runtime/ChatRuntime';
import type { AsyncSubagentCompletion } from '../../../core/runtime/types';
import { parseTodoInput } from '../../../core/tools/todo';
import { extractResolvedAnswers, extractResolvedAnswersFromResultText } from '../../../core/tools/toolInput';
import {
  isEditTool,
  isSubagentToolName,
  isWriteEditTool,
  skipsBlockedDetection,
  TOOL_AGENT_OUTPUT,
  TOOL_APPLY_PATCH,
  TOOL_ASK_USER_QUESTION,
  TOOL_TASK,
  TOOL_TODO_WRITE,
  TOOL_WRITE,
} from '../../../core/tools/toolNames';
import { extractToolResultContent } from '../../../core/tools/toolResultContent';
import type { ChatMessage, StreamChunk, SubagentInfo, ToolCallInfo, UsageInfo } from '../../../core/types';
import type { SDKToolUseResult } from '../../../core/types/diff';
import { CornerDots, type DotState } from '../../../shared/cornerDots/CornerDots';
import { resolveActiveTurnDotState } from '../../../shared/cornerDots/toolDotState';
import {
  cancelScheduledAnimationFrame,
  scheduleAnimationFrame,
  type ScheduledAnimationFrame,
} from '../../../utils/animationFrame';
import { formatDurationMmSs } from '../../../utils/date';
import { extractDiffData } from '../../../utils/diff';
import { hasStreamingMathDelimiters } from '../../../utils/markdownMath';
import { getActiveDocument } from '../../../utils/obsidianCompat';
import { getVaultPath, normalizePathForVault } from '../../../utils/path';
import type { FeatureAppHost } from '../../FeatureAppHost';
import { FLAVOR_TEXTS } from '../constants';
import type { MessageRenderer, RenderContentOptions } from '../rendering/MessageRenderer';
import { resolveSubagentLifecycleAdapter } from '../rendering/subagentLifecycleResolution';
import {
  createSubagentBlock,
  finalizeSubagentBlock,
  type SubagentState,
} from '../rendering/SubagentRenderer';
import {
  createThinkingBlock,
  finalizeThinkingBlock,
} from '../rendering/ThinkingBlockRenderer';
import {
  getToolName,
  getToolSummary,
  isBlockedToolResult,
  renderToolCall,
  updateToolCallResult,
} from '../rendering/ToolCallRenderer';
import {
  createLiveToolGroup,
  type LiveToolGroupState,
} from '../rendering/ToolGroupRenderer';
import { mayContainUiFence } from '../rendering/ui/fenceSplitter';
import {
  createWriteEditBlock,
  finalizeWriteEditBlock,
  updateWriteEditWithDiff,
} from '../rendering/WriteEditRenderer';
import type { SubagentManager } from '../services/SubagentManager';
import type { ChatState } from '../state/ChatState';
import type { FileContextManager } from '../ui/FileContext';
import { hasContextWindowOverride, recalculateUsageForModel } from '../utils/usageInfo';

export interface StreamControllerDeps {
  plugin: FeatureAppHost;
  state: ChatState;
  renderer: MessageRenderer;
  subagentManager: SubagentManager;
  getMessagesEl: () => HTMLElement;
  getFileContextManager: () => FileContextManager | null;
  updateQueueIndicator: () => void;
  /** Get the agent service from the tab. */
  getAgentService?: () => ChatRuntime | null;
  enqueueBackgroundWork?: (work: () => Promise<void>) => Promise<void> | null;
  persistConversation?: () => Promise<void>;
}

export class StreamController {
  private static readonly ASYNC_SUBAGENT_RESULT_RETRY_DELAYS_MS = [200, 600, 1500] as const;

  /**
   * Minimum wall-clock spacing between streamed markdown renders. Stream chunks
   * arrive faster than anyone reads, and every render re-parses the whole
   * accumulated body — rendering at animation-frame rate makes the cost grow
   * quadratically with reply size. The scheduled rAF frame simply re-arms
   * itself until the interval elapses, so coalescing still rides the existing
   * scheduler instead of a second one.
   */
  private static readonly MIN_STREAM_RENDER_INTERVAL_MS = 100;

  private deps: StreamControllerDeps;
  /** Assistant message currently streaming, used to key generated-UI state. */
  private activeAssistantMessageId: string | null = null;
  private pendingTextRenderFrame: ScheduledAnimationFrame | null = null;
  private pendingTextRenderPromise: Promise<void> | null = null;
  private resolvePendingTextRender: (() => void) | null = null;
  private isTextRenderRunning = false;
  private textRenderGeneration = 0;
  /** performance.now() of the last executed text render; -Infinity = due now. */
  private lastTextRenderAtMs = Number.NEGATIVE_INFINITY;
  private pendingThinkingRenderFrame: ScheduledAnimationFrame | null = null;
  private pendingThinkingRenderPromise: Promise<void> | null = null;
  private resolvePendingThinkingRender: (() => void) | null = null;
  private isThinkingRenderRunning = false;
  private thinkingRenderGeneration = 0;
  /** performance.now() of the last executed thinking render; -Infinity = due now. */
  private lastThinkingRenderAtMs = Number.NEGATIVE_INFINITY;
  private pendingToolOutputFrames = new Map<string, ScheduledAnimationFrame>();
  private pendingScrollFrame: ScheduledAnimationFrame | null = null;
  private pendingAsyncSubagentRetryTimers = new Set<{
    id: number;
    ownerWindow: Window;
  }>();

  // Provider lifecycle agent tracking (spawn → wait/close lifecycle)
  private lifecycleSubagentStates = new Map<string, SubagentState>(); // spawn callId → SubagentState
  private lifecycleAgentIdToSpawnId = new Map<string, string>();      // agentId → spawn callId

  // Tool grouping state for consecutive tool calls
  private activeToolGroup: LiveToolGroupState | null = null;
  private currentToolSequence: ToolCallInfo[] = [];

  // Active turn semantic indicator state (CornerDots)
  private activeToolNames = new Map<string, string>();
  private thinkingIndicatorDots: CornerDots | null = null;

  constructor(deps: StreamControllerDeps) {
    this.deps = deps;
  }

  private getActiveProviderId(): ProviderId {
    return this.deps.getAgentService?.()?.providerId ?? DEFAULT_CHAT_PROVIDER_ID;
  }

  private getSubagentLifecycleAdapter(toolName?: string): ProviderSubagentLifecycleAdapter | null {
    return resolveSubagentLifecycleAdapter(this.getActiveProviderId(), toolName);
  }

  private normalizeToolResultContent(content: unknown): string {
    return extractToolResultContent(content, { fallbackIndent: 2 });
  }

  // ============================================
  // Stream Chunk Handling
  // ============================================

  async handleStreamChunk(chunk: StreamChunk, msg: ChatMessage): Promise<void> {
    const { state } = this.deps;
    this.activeAssistantMessageId = msg.id;

    switch (chunk.type) {
      case 'thinking':
        // Flush pending tools before rendering new content type
        this.flushPendingTools();
        this.finalizeActiveToolGroup();
        if (state.currentTextEl) {
          await this.finalizeCurrentTextBlock(msg);
        }
        // Consecutive reasoning chunks belong to the same thinking block; only
        // a change of contentType (text or a tool call) closes it. Finalizing
        // here would emit one collapsed block per reasoning fragment.
        await this.appendThinking(chunk.content);
        break;

      case 'text':
        // Flush pending tools before rendering new content type
        this.flushPendingTools();
        this.finalizeActiveToolGroup();
        if (state.currentThinkingState) {
          await this.finalizeCurrentThinkingBlock(msg);
        }
        msg.content += chunk.content;
        await this.appendText(chunk.content);
        break;

      case 'tool_use': {
        if (state.currentThinkingState) {
          await this.finalizeCurrentThinkingBlock(msg);
        }
        await this.finalizeCurrentTextBlock(msg);

        const subagentLifecycleAdapter = this.getSubagentLifecycleAdapter(chunk.name);
        if (!subagentLifecycleAdapter?.isHiddenTool(chunk.name)) {
          this.trackActiveToolDotState(chunk.id, chunk.name);
        }

        if (isSubagentToolName(chunk.name)) {
          // Flush pending tools before Agent
          this.flushPendingTools();
          this.finalizeActiveToolGroup();
          this.handleTaskToolUseViaManager(chunk, msg);
          break;
        }

        if (chunk.name === TOOL_AGENT_OUTPUT) {
          this.handleAgentOutputToolUse(chunk, msg);
          break;
        }

        if (subagentLifecycleAdapter?.isSpawnTool(chunk.name)) {
          this.flushPendingTools();
          this.finalizeActiveToolGroup();
          this.handleProviderSubagentSpawn(chunk, msg, subagentLifecycleAdapter);
          break;
        }
        if (subagentLifecycleAdapter?.isHiddenTool(chunk.name)) {
          this.handleProviderHiddenSubagentTool(chunk, msg);
          break;
        }

        this.handleRegularToolUse(chunk, msg);
        break;
      }

      case 'tool_result': {
        this.releaseActiveToolDotState(chunk.id);
        await this.handleToolResult(chunk, msg);
        break;
      }

      case 'subagent_tool_use':
        this.trackActiveToolDotState(chunk.id, chunk.name);
        await this.handleSubagentChunk(chunk, msg);
        break;

      case 'subagent_tool_result':
        this.releaseActiveToolDotState(chunk.id);
        await this.handleSubagentChunk(chunk, msg);
        break;

      case 'tool_output':
        this.handleToolOutput(chunk, msg);
        break;

      case 'notice':
        this.flushPendingTools();
        this.finalizeActiveToolGroup();
        await this.appendText(`\n\n**${chunk.level === 'warning' ? 'Blocked' : 'Notice'}:** ${chunk.content}`);
        break;

      case 'error':
        // Flush pending tools before rendering error message
        this.flushPendingTools();
        this.finalizeActiveToolGroup();
        await this.appendText(`\n\n**Error:** ${chunk.content}`);
        break;

      case 'done':
        this.activeToolNames.clear();
        this.syncThinkingDotsState();
        // Flush any remaining pending tools
        this.flushPendingTools();
        this.finalizeActiveToolGroup();
        // Completion must paint everything the render interval still holds,
        // including the final chunk.
        await this.flushPendingTextRender();
        await this.flushPendingThinkingRender();
        break;

      case 'context_compacted': {
        this.flushPendingTools();
        this.finalizeActiveToolGroup();
        if (state.currentThinkingState) {
          await this.finalizeCurrentThinkingBlock(msg);
        }
        await this.finalizeCurrentTextBlock(msg);
        msg.contentBlocks = msg.contentBlocks || [];
        msg.contentBlocks.push({ type: 'context_compacted' });
        this.renderCompactBoundary();
        break;
      }

      case 'usage': {
        // Skip usage updates from other sessions or when flagged (during session reset)
        const currentSessionId = this.deps.getAgentService?.()?.getSessionId() ?? null;
        const chunkSessionId = chunk.sessionId ?? null;
        if (
          (chunkSessionId && currentSessionId && chunkSessionId !== currentSessionId) ||
          (chunkSessionId && !currentSessionId)
        ) {
          break;
        }
        // Skip usage updates when subagents ran (SDK reports cumulative usage including subagents)
        if (this.deps.subagentManager.subagentsSpawnedThisStream > 0) {
          break;
        }
        if (!state.ignoreUsageUpdates) {
          const activeModel = this.getActiveProviderModel();
          const usage = activeModel && !chunk.usage.model
            ? { ...chunk.usage, model: activeModel }
            : chunk.usage;
          state.usage = this.normalizeUsageContextWindow(usage);
        }
        break;
      }

      default:
        break;
    }
  }

  // ============================================
  // Tool Use Handling
  // ============================================

  /**
   * Handles regular tool_use chunks by buffering them.
   * Tools are rendered when flushPendingTools is called (on next content type or tool_result).
   */

  /**
   * Appends a new running tool call to the message. When withContentBlock is
   * true, also records the ordering entry so renderers can interleave content.
   */
  private pushToolCall(
    msg: ChatMessage,
    chunk: { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> },
    withContentBlock: boolean,
  ): ToolCallInfo {
    const toolCall: ToolCallInfo = {
      id: chunk.id,
      name: chunk.name,
      input: chunk.input,
      status: 'running',
      isExpanded: false,
    };
    msg.toolCalls = msg.toolCalls || [];
    msg.toolCalls.push(toolCall);
    if (withContentBlock) {
      msg.contentBlocks = msg.contentBlocks || [];
      msg.contentBlocks.push({ type: 'tool_use', toolId: chunk.id });
    }
    return toolCall;
  }
  private handleRegularToolUse(
    chunk: { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> },
    msg: ChatMessage
  ): void {
    const { state } = this.deps;

    // Check if this is an update to an existing tool call
    const existingToolCall = msg.toolCalls?.find(tc => tc.id === chunk.id);
    if (existingToolCall) {
      const newInput = chunk.input || {};
      if (Object.keys(newInput).length > 0) {
        existingToolCall.input = { ...existingToolCall.input, ...newInput };

        // Re-parse TodoWrite on input updates (streaming may complete the input)
        if (existingToolCall.name === TOOL_TODO_WRITE) {
          const todos = parseTodoInput(existingToolCall.input);
          if (todos) {
            this.deps.state.currentTodos = todos;
          }
        }

        // Capture plan file path on input updates (file_path may arrive in a later chunk)
        if (existingToolCall.name === TOOL_WRITE) {
          this.capturePlanFilePath(existingToolCall.input);
        }

        // If already rendered, update the header name + summary
        const toolEl = state.toolCallElements.get(chunk.id);
        if (toolEl) {
          const nameEl = toolEl.querySelector('.claudian-plus-tool-name')
            ?? toolEl.querySelector('.claudian-plus-write-edit-name');
          if (nameEl) {
            nameEl.setText(getToolName(existingToolCall.name, existingToolCall.input));
          }
          const summaryEl = toolEl.querySelector('.claudian-plus-tool-summary')
            ?? toolEl.querySelector('.claudian-plus-write-edit-summary');
          if (summaryEl) {
            summaryEl.setText(getToolSummary(existingToolCall.name, existingToolCall.input));
          }
        }
        this.activeToolGroup?.updateStatus();
        // If still pending, the updated input is already in the toolCall object
      }
      return;
    }

    // Create new tool call and record it for render ordering
    const toolCall = this.pushToolCall(msg, chunk, true);
    this.currentToolSequence.push(toolCall);

    // TodoWrite: update panel state immediately (side effect), but still buffer render
    if (chunk.name === TOOL_TODO_WRITE) {
      const todos = parseTodoInput(chunk.input);
      if (todos) {
        this.deps.state.currentTodos = todos;
      }
    }

    // Track Write to provider plan directory for plan mode (used by approve-new-session)
    if (chunk.name === TOOL_WRITE) {
      this.capturePlanFilePath(chunk.input);
    }

    // Buffer the tool call instead of rendering immediately
    if (state.currentContentEl) {
      let parentEl: HTMLElement = state.currentContentEl;

      if (this.currentToolSequence.length >= 2) {
        if (!this.activeToolGroup) {
          const firstTool = this.currentToolSequence[0];
          const firstToolEl = state.toolCallElements.get(firstTool.id);
          this.activeToolGroup = createLiveToolGroup(state.currentContentEl, { initiallyExpanded: true });

          if (firstToolEl && firstToolEl.parentElement === state.currentContentEl) {
            state.currentContentEl.insertBefore(this.activeToolGroup.containerEl, firstToolEl);
            this.activeToolGroup.listEl.appendChild(firstToolEl);
            this.activeToolGroup.addToolCall(firstTool, firstToolEl);
          } else {
            const pendingFirst = state.pendingTools.get(firstTool.id);
            if (pendingFirst) {
              pendingFirst.parentEl = this.activeToolGroup.listEl;
            }
            this.activeToolGroup.addToolCall(firstTool);
          }
        }

        parentEl = this.activeToolGroup.listEl;
        this.activeToolGroup.addToolCall(toolCall);
        this.scrollToBottom();
      }

      state.pendingTools.set(chunk.id, {
        toolCall,
        parentEl,
      });
      this.showThinkingIndicator();
    }
  }

  /** Provider owning the current stream, resolved the same way the active model is. */
  private getActiveUsageProviderId(): ProviderId | null {
    const conversation = this.deps.state.currentConversationId
      ? this.deps.plugin.getConversationSync(this.deps.state.currentConversationId)
      : null;
    if (conversation) {
      return conversation.providerId;
    }

    return this.deps.getAgentService?.()?.providerId ?? null;
  }

  private getActiveProviderModel(): string | undefined {
    const conversation = this.deps.state.currentConversationId
      ? this.deps.plugin.getConversationSync(this.deps.state.currentConversationId)
      : null;
    if (conversation) {
      return resolveConversationModel(
        this.deps.plugin.settings,
        conversation.providerId,
        conversation,
      ).model;
    }

    const service = this.deps.getAgentService?.();
    const serviceModel = service?.getAuxiliaryModel?.();
    if (serviceModel) {
      return serviceModel;
    }

    const providerId = service?.providerId;
    if (!providerId) {
      return undefined;
    }

    const settings = ProviderSettingsCoordinator.getProviderSettingsSnapshot(
      this.deps.plugin.settings,
      providerId,
    );
    return typeof settings.model === 'string' ? settings.model : undefined;
  }

  /**
   * Providers that report their own window (Codex, Claude runtime, ACP) are authoritative and
   * keep it. A provider that reports token counts without a window (Antigravity) gets the window
   * its ChatUIConfig declares, the same fallback the model-switch path already applies. An
   * unknown window (0) stays unknown rather than being invented.
   *
   * An explicit user pick wins over a provider-reported window: otherwise every new usage chunk
   * would snap the percentage back to the provider's number.
   */
  private normalizeUsageContextWindow(usage: UsageInfo): UsageInfo {
    const model = usage.model;
    const providerId = this.getActiveUsageProviderId();
    const providerSettings = model && providerId
      ? ProviderSettingsCoordinator.getProviderSettingsSnapshot(
        this.deps.plugin.settings,
        providerId,
      )
      : null;
    const customLimits = providerSettings?.customContextLimits;
    const uiConfig = providerId ? ProviderRegistry.getChatUIConfig(providerId) : null;
    // The provider owns its model-id spelling: a pin written under the selection
    // id must still apply to the runtime id a usage chunk carries. Asking the
    // provider avoids a bare key lookup that silently drops the user's choice.
    const isPinned = Boolean(model && uiConfig && (
      uiConfig.hasContextWindowOverride
        ? uiConfig.hasContextWindowOverride(model, customLimits)
        : hasContextWindowOverride(model, customLimits)
    ));
    const pinnedWindow = isPinned && model && uiConfig
      ? uiConfig.getContextWindowSize(model, customLimits, providerSettings ?? undefined)
      : null;

    if (pinnedWindow === null
      && usage.contextWindowIsAuthoritative === true
      && usage.contextWindow > 0) {
      return usage;
    }
    if (!model || !providerId || !providerSettings || !uiConfig) {
      return usage;
    }

    const contextWindow = pinnedWindow ?? uiConfig.getContextWindowSize(
      model,
      providerSettings.customContextLimits,
      providerSettings,
    );
    if (!Number.isFinite(contextWindow) || contextWindow <= 0) {
      return usage;
    }

    return recalculateUsageForModel(usage, model, contextWindow, {
      overrideContextWindow: pinnedWindow !== null,
    });
  }

  private shouldDeferMathRendering(): boolean {
    return this.deps.plugin.settings.deferMathRenderingDuringStreaming !== false;
  }

  private shouldExpandFileEditsByDefault(): boolean {
    return this.deps.plugin.settings.expandFileEditsByDefault === true;
  }

  private getStreamingRenderOptions(
    content: string,
    extra: { stripMemoryDirective?: boolean } = {},
  ): RenderContentOptions {
    const options: RenderContentOptions = { streaming: true };
    if (extra.stripMemoryDirective && content.toLowerCase().includes('claudian-')) {
      options.stripMemoryDirective = true;
    }
    if (mayContainUiFence(content)) {
      options.allowUi = true;
      options.messageId = this.activeAssistantMessageId ?? 'live';
    }
    if (this.shouldDeferMathRendering() && hasStreamingMathDelimiters(content)) {
      options.deferMath = true;
    }
    return options;
  }

  private capturePlanFilePath(input: Record<string, unknown>): void {
    const filePath = input.file_path as string | undefined;
    if (!filePath) return;

    const planPathPrefix = this.deps.getAgentService?.()?.getCapabilities().planPathPrefix;
    if (planPathPrefix && filePath.replace(/\\/g, '/').includes(planPathPrefix)) {
      this.deps.state.planFilePath = filePath;
    }
  }

  private finalizeActiveToolGroup(): void {
    if (this.activeToolGroup) {
      this.activeToolGroup.finalize();
      this.activeToolGroup = null;
    }
    this.currentToolSequence = [];
  }

  /**
   * Flushes all pending tool calls by rendering them.
   * Called when a different content type arrives or stream ends.
   */
  private flushPendingTools(): void {
    const { state } = this.deps;

    if (state.pendingTools.size === 0) {
      return;
    }

    // Render pending tools in order (Map preserves insertion order)
    for (const toolId of state.pendingTools.keys()) {
      this.renderPendingTool(toolId);
    }

    state.pendingTools.clear();
    this.scrollToBottom();
  }

  /**
   * Renders a single pending tool call and moves it from pending to rendered state.
   */
  private renderPendingTool(toolId: string): void {
    const { state } = this.deps;
    const pending = state.pendingTools.get(toolId);
    if (!pending) return;

    const { toolCall, parentEl } = pending;
    if (!parentEl) return;
    let toolEl: HTMLElement;
    if (isWriteEditTool(toolCall.name)) {
      const writeEditState = createWriteEditBlock(parentEl, toolCall, {
        initiallyExpanded: this.shouldExpandFileEditsByDefault(),
      });
      state.writeEditStates.set(toolId, writeEditState);
      state.toolCallElements.set(toolId, writeEditState.wrapperEl);
      toolEl = writeEditState.wrapperEl;
    } else {
      toolEl = renderToolCall(parentEl, toolCall, state.toolCallElements, {
        initiallyExpanded: toolCall.name === TOOL_APPLY_PATCH && this.shouldExpandFileEditsByDefault(),
      });
    }
    if (toolEl) {
      this.activeToolGroup?.registerRenderedTool(toolId, toolEl);
    }
    state.pendingTools.delete(toolId);
  }

  private handleToolOutput(
    chunk: { type: 'tool_output'; id: string; content: string },
    msg: ChatMessage,
  ): void {
    const { state } = this.deps;

    if (state.pendingTools.has(chunk.id)) {
      this.renderPendingTool(chunk.id);
    }

    const existingToolCall = msg.toolCalls?.find(tc => tc.id === chunk.id);
    if (!existingToolCall) {
      return;
    }

    existingToolCall.result = (existingToolCall.result ?? '') + chunk.content;
    this.scheduleToolOutputRender(chunk.id, existingToolCall);
    this.showThinkingIndicator();
  }

  // ============================================
  // Provider lifecycle subagents (spawn → wait/close)
  // ============================================

  private handleProviderSubagentSpawn(
    chunk: { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> },
    msg: ChatMessage,
    adapter: ProviderSubagentLifecycleAdapter,
  ): void {
    const { state } = this.deps;

    const toolCall = this.pushToolCall(msg, chunk, true);

    // Render as subagent block immediately
    if (state.currentContentEl) {
      this.flushPendingTools();
      const subagentInfo = adapter.buildSubagentInfo(toolCall, msg.toolCalls);

      const subagentState = createSubagentBlock(state.currentContentEl, chunk.id, {
        description: subagentInfo.description,
        prompt: subagentInfo.prompt,
      });
      this.lifecycleSubagentStates.set(chunk.id, subagentState);
      this.scrollToBottom();
    }
  }

  private handleProviderHiddenSubagentTool(
    chunk: { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> },
    msg: ChatMessage
  ): void {
    // Track in toolCalls for data completeness, but don't create DOM or content block
    this.pushToolCall(msg, chunk, false);
  }

  /**
   * Handles tool_result for provider lifecycle subagent tools.
   * Returns true if the result was consumed (caller should return early).
   */
  private handleProviderSubagentResult(
    chunk: { type: 'tool_result'; id: string; content: string; isError?: boolean },
    msg: ChatMessage
  ): boolean {
    const existingToolCall = msg.toolCalls?.find(tc => tc.id === chunk.id);
    if (!existingToolCall) return false;
    const normalizedContent = this.normalizeToolResultContent(chunk.content);

    const adapter = this.getSubagentLifecycleAdapter(existingToolCall.name);
    if (!adapter) return false;

    if (adapter.isSpawnTool(existingToolCall.name)) {
      existingToolCall.status = chunk.isError ? 'error' : 'completed';
      existingToolCall.result = normalizedContent;

      const spawnResult = adapter.extractSpawnResult(normalizedContent);
      if (spawnResult.agentId) {
        this.lifecycleAgentIdToSpawnId.set(spawnResult.agentId, chunk.id);
      }

      const subagentInfo = adapter.buildSubagentInfo(existingToolCall, msg.toolCalls ?? []);
      const subagentState = this.lifecycleSubagentStates.get(chunk.id);
      if (subagentState) {
        subagentState.info.description = subagentInfo.description;
        subagentState.info.prompt = subagentInfo.prompt;
        subagentState.labelEl.setText(
          subagentInfo.description.length > 40
            ? subagentInfo.description.substring(0, 40) + '...'
            : subagentInfo.description
        );
      }

      if (chunk.isError) {
        if (subagentState) {
          finalizeSubagentBlock(subagentState, normalizedContent || 'Error', true);
        }
      }
      return true;
    }

    if (adapter.isWaitTool(existingToolCall.name)) {
      existingToolCall.status = chunk.isError ? 'error' : 'completed';
      existingToolCall.result = normalizedContent;

      for (const spawnId of adapter.resolveSpawnToolIds(
        existingToolCall,
        this.lifecycleAgentIdToSpawnId,
      )) {
        const spawnToolCall = msg.toolCalls?.find(tc => tc.id === spawnId);
        const subagentState = this.lifecycleSubagentStates.get(spawnId);
        if (!spawnToolCall || !subagentState) continue;

        const subagentInfo = adapter.buildSubagentInfo(spawnToolCall, msg.toolCalls ?? []);
        subagentState.info.description = subagentInfo.description;
        subagentState.info.prompt = subagentInfo.prompt;

        if (subagentInfo.status === 'completed' || subagentInfo.status === 'error') {
          this.releaseActiveToolDotState(spawnId);
          finalizeSubagentBlock(
            subagentState,
            subagentInfo.result || (subagentInfo.status === 'error' ? 'Error' : 'DONE'),
            subagentInfo.status === 'error'
          );
        }
      }
      return true;
    }

    if (adapter.isCloseTool(existingToolCall.name)) {
      existingToolCall.status = chunk.isError ? 'error' : 'completed';
      existingToolCall.result = normalizedContent;
      return true;
    }

    return false;
  }

  private async handleToolResult(
    chunk: { type: 'tool_result'; id: string; content: string; isError?: boolean; toolUseResult?: SDKToolUseResult },
    msg: ChatMessage
  ): Promise<void> {
    const { state, subagentManager } = this.deps;
    const normalizedContent = this.normalizeToolResultContent(chunk.content);

    // Resolve pending Task before processing result.
    if (subagentManager.hasPendingTask(chunk.id)) {
      this.renderPendingTaskFromTaskResultViaManager(chunk, msg);
    }

    // Check if it's a sync subagent result
    const subagentState = subagentManager.getSyncSubagent(chunk.id);
    if (subagentState) {
      this.finalizeSubagent(chunk, msg);
      this.scrollToBottom();
      return;
    }

    // Check if it's an async task result
    if (await this.handleAsyncTaskToolResult(chunk)) {
      this.showThinkingIndicator();
      this.scrollToBottom();
      return;
    }

    // Check if it's an agent output result
    if (await this.handleAgentOutputToolResult(chunk)) {
      this.showThinkingIndicator();
      this.scrollToBottom();
      return;
    }

    if (this.handleProviderSubagentResult(chunk, msg)) {
      this.showThinkingIndicator();
      this.scrollToBottom();
      return;
    }

    // Check if tool is still pending (buffered) - render it now before applying result
    if (state.pendingTools.has(chunk.id)) {
      this.renderPendingTool(chunk.id);
    }

    const existingToolCall = msg.toolCalls?.find(tc => tc.id === chunk.id);

    // Regular tool result
    const isBlocked = isBlockedToolResult(normalizedContent, chunk.isError);

    if (existingToolCall) {
      // Tools that resolve via dedicated callbacks (not content-based) skip
      // blocked detection — their status is determined solely by isError
      if (chunk.isError) {
        existingToolCall.status = 'error';
      } else if (!skipsBlockedDetection(existingToolCall.name) && isBlocked) {
        existingToolCall.status = 'blocked';
      } else {
        existingToolCall.status = 'completed';
      }
      existingToolCall.result = normalizedContent;

      if (existingToolCall.name === TOOL_ASK_USER_QUESTION) {
        const answers =
          extractResolvedAnswers(chunk.toolUseResult) ??
          extractResolvedAnswersFromResultText(normalizedContent);
        if (answers) existingToolCall.resolvedAnswers = answers;
      }

      const writeEditState = state.writeEditStates.get(chunk.id);
      if (writeEditState && isWriteEditTool(existingToolCall.name)) {
        if (!chunk.isError && !isBlocked) {
          const diffData = extractDiffData(chunk.toolUseResult, existingToolCall);
          if (diffData) {
            existingToolCall.diffData = diffData;
            updateWriteEditWithDiff(writeEditState, diffData);
          }
        }
        finalizeWriteEditBlock(writeEditState, chunk.isError || isBlocked);
      } else {
        this.cancelPendingToolOutputRender(chunk.id);
        updateToolCallResult(chunk.id, existingToolCall, state.toolCallElements);
      }

      // Notify Obsidian vault so the file tree refreshes after Write/Edit/NotebookEdit
      if (!chunk.isError && !isBlocked && isEditTool(existingToolCall.name)) {
        this.notifyVaultFileChange(existingToolCall.input);
      }

      // Runtime apply_patch: refresh each changed file path
      if (!chunk.isError && !isBlocked && existingToolCall.name === TOOL_APPLY_PATCH) {
        this.notifyApplyPatchFileChanges(existingToolCall.input);
      }

      this.activeToolGroup?.updateStatus();
    }

    this.showThinkingIndicator();
    this.scrollToBottom();
  }

  // ============================================
  // Text Block Management
  // ============================================

  async appendText(text: string): Promise<void> {
    const { state } = this.deps;
    if (!state.currentContentEl) return;

    this.hideThinkingIndicator();

    if (!state.currentTextEl) {
      state.currentTextEl = state.currentContentEl.createDiv({ cls: 'claudian-plus-text-block' });
      state.currentTextContent = '';
    }

    state.currentTextContent += text;
    void this.scheduleCurrentTextRender();
  }

  async finalizeCurrentTextBlock(msg?: ChatMessage): Promise<void> {
    const { state, renderer } = this.deps;
    await this.flushPendingTextRender();

    if (msg && state.currentTextContent) {
      const content = state.currentTextContent;
      const hasUi = mayContainUiFence(content);
      const hasMemoryDirective = content.toLowerCase().includes('claudian-');
      const needsFinalMathRender = this.shouldDeferMathRendering()
        && hasStreamingMathDelimiters(content);
      if (state.currentTextEl) {
        if (hasUi) {
          await renderer.renderContent(state.currentTextEl, content, {
            allowUi: true,
            stripMemoryDirective: true,
            messageId: msg.id,
            streaming: false,
            // The streaming frames keyed widget state by message id; move it to
            // the content key that survives reload and replay.
            migrateFromLive: true,
          });
        } else if (hasMemoryDirective) {
          // Finalize strips completed memory fences (and renders math if also deferred).
          await renderer.renderContent(state.currentTextEl, content, {
            stripMemoryDirective: true,
          });
        } else if (needsFinalMathRender) {
          // Finalize deferred streaming math once with the original LaTeX delimiters.
          await renderer.renderContent(state.currentTextEl, content);
        } else {
          renderer.finalizeStreamingMarkdown?.(state.currentTextEl);
        }
      }
      msg.contentBlocks = msg.contentBlocks || [];
      msg.contentBlocks.push({ type: 'text', content: state.currentTextContent });
      // Copy button added here (not during streaming) to match history-loaded messages
      if (state.currentTextEl) {
        renderer.addTextCopyButton(state.currentTextEl, state.currentTextContent);
      }
    } else if (state.currentTextEl) {
      renderer.finalizeStreamingMarkdown?.(state.currentTextEl);
    }
    state.currentTextEl = null;
    state.currentTextContent = '';
  }

  private scheduleCurrentTextRender(): Promise<void> {
    if (!this.pendingTextRenderPromise) {
      this.pendingTextRenderPromise = new Promise(resolve => {
        this.resolvePendingTextRender = resolve;
      });
    }

    this.scheduleTextRenderFrame();

    return this.pendingTextRenderPromise;
  }

  /**
   * Whether a streamed markdown render may execute now. Defers while the owner
   * document is hidden (data keeps accumulating in state) and until the
   * minimum interval since the previous render has elapsed.
   */
  private isStreamRenderDue(lastRenderAtMs: number, ownerDoc: Document | null): boolean {
    if (ownerDoc?.hidden === true) {
      return false;
    }
    if (lastRenderAtMs === Number.NEGATIVE_INFINITY) {
      return true;
    }
    return performance.now() - lastRenderAtMs >= StreamController.MIN_STREAM_RENDER_INTERVAL_MS;
  }

  private getStreamingRenderDoc(): Document | null {
    const { state } = this.deps;
    return state.currentTextEl?.ownerDocument
      ?? state.currentContentEl?.ownerDocument
      ?? this.deps.getMessagesEl().ownerDocument
      ?? null;
  }

  private getThinkingRenderDoc(): Document | null {
    const { state } = this.deps;
    return state.currentThinkingState?.contentEl.ownerDocument
      ?? state.currentContentEl?.ownerDocument
      ?? this.deps.getMessagesEl().ownerDocument
      ?? null;
  }

  private scheduleTextRenderFrame(): void {
    if (
      this.pendingTextRenderPromise
      && this.pendingTextRenderFrame === null
      && !this.isTextRenderRunning
    ) {
      this.pendingTextRenderFrame = scheduleAnimationFrame(() => {
        this.pendingTextRenderFrame = null;
        if (!this.isStreamRenderDue(this.lastTextRenderAtMs, this.getStreamingRenderDoc())) {
          // Stay on the same rAF path and re-arm until the render is due.
          this.scheduleTextRenderFrame();
          return;
        }
        void this.renderPendingText();
      }, this.getStreamingRenderWindow());
    }
  }

  private async flushPendingTextRender(): Promise<void> {
    const pendingRender = this.pendingTextRenderPromise;
    if (!pendingRender) return;

    if (this.pendingTextRenderFrame !== null) {
      cancelScheduledAnimationFrame(this.pendingTextRenderFrame);
      this.pendingTextRenderFrame = null;
      void this.renderPendingText();
    }

    await pendingRender;
  }

  private async renderPendingText(): Promise<void> {
    if (this.isTextRenderRunning) return;
    this.isTextRenderRunning = true;
    const renderGeneration = this.textRenderGeneration;

    const { state, renderer } = this.deps;
    const textEl = state.currentTextEl;
    const content = state.currentTextContent;

    try {
      if (textEl) {
        this.lastTextRenderAtMs = performance.now();
        const options = this.getStreamingRenderOptions(content, { stripMemoryDirective: true });
        if (options) {
          await renderer.renderContent(textEl, content, options);
        } else {
          await renderer.renderContent(textEl, content);
        }
        if (renderGeneration === this.textRenderGeneration) {
          // A delta that does not add a visual line cannot move the scroll
          // position; asking to follow anyway would force a layout read per frame.
          if (renderer.consumeStreamingVisualChange(textEl)) {
            this.scrollToBottom();
          }
        }
      }
    } catch {
      // MessageRenderer owns user-visible render fallback; keep stream state moving.
    } finally {
      this.isTextRenderRunning = false;
    }

    // A new conversation can begin while markdown rendering awaits. Its
    // pending promise belongs to the new generation and must never be
    // resolved or cleared by this stale render.
    if (renderGeneration !== this.textRenderGeneration) {
      this.scheduleTextRenderFrame();
      return;
    }

    if (state.currentTextEl === textEl && state.currentTextContent !== content) {
      this.scheduleTextRenderFrame();
      return;
    }

    const resolve = this.resolvePendingTextRender;
    this.pendingTextRenderPromise = null;
    this.resolvePendingTextRender = null;
    resolve?.();
  }

  private cancelPendingTextRender(): void {
    this.textRenderGeneration += 1;
    if (this.pendingTextRenderFrame !== null) {
      cancelScheduledAnimationFrame(this.pendingTextRenderFrame);
      this.pendingTextRenderFrame = null;
    }

    const resolve = this.resolvePendingTextRender;
    this.pendingTextRenderPromise = null;
    this.resolvePendingTextRender = null;
    resolve?.();
  }

  private scheduleToolOutputRender(toolId: string, toolCall: ToolCallInfo): void {
    if (this.pendingToolOutputFrames.has(toolId)) return;

    const frame = scheduleAnimationFrame(() => {
      this.pendingToolOutputFrames.delete(toolId);
      updateToolCallResult(toolId, toolCall, this.deps.state.toolCallElements);
      this.scrollToBottom();
    }, this.getMessagesWindow());
    this.pendingToolOutputFrames.set(toolId, frame);
  }

  private cancelPendingToolOutputRender(toolId: string): void {
    const frame = this.pendingToolOutputFrames.get(toolId);
    if (!frame) return;

    cancelScheduledAnimationFrame(frame);
    this.pendingToolOutputFrames.delete(toolId);
  }

  private cancelPendingToolOutputRenders(): void {
    for (const frame of this.pendingToolOutputFrames.values()) {
      cancelScheduledAnimationFrame(frame);
    }
    this.pendingToolOutputFrames.clear();
  }

  // ============================================
  // Thinking Block Management
  // ============================================

  async appendThinking(content: string): Promise<void> {
    const { state, renderer } = this.deps;
    if (!state.currentContentEl) return;

    this.hideThinkingIndicator();
    if (!state.currentThinkingState) {
      state.currentThinkingState = createThinkingBlock(
        state.currentContentEl,
        (el, md) => renderer.renderContent(el, md)
      );
    }

    state.currentThinkingState.content += content;
    void this.scheduleCurrentThinkingRender();
  }

  async finalizeCurrentThinkingBlock(msg?: ChatMessage): Promise<void> {
    const { state, renderer } = this.deps;
    if (!state.currentThinkingState) return;
    await this.flushPendingThinkingRender();

    const thinkingState = state.currentThinkingState;
    const hasUi = mayContainUiFence(thinkingState.content);
    const needsFinalMathRender = this.shouldDeferMathRendering()
      && hasStreamingMathDelimiters(thinkingState.content);
    if (hasUi) {
      await renderer.renderContent(thinkingState.contentEl, thinkingState.content, {
        allowUi: true,
        messageId: msg?.id ?? this.activeAssistantMessageId ?? 'live',
        streaming: false,
        migrateFromLive: true,
      });
    } else if (needsFinalMathRender) {
      await renderer.renderContent(thinkingState.contentEl, thinkingState.content);
    } else {
      renderer.finalizeStreamingMarkdown?.(thinkingState.contentEl);
    }

    const durationSeconds = finalizeThinkingBlock(thinkingState);

    if (msg && thinkingState.content) {
      msg.contentBlocks = msg.contentBlocks || [];
      msg.contentBlocks.push({
        type: 'thinking',
        content: thinkingState.content,
        durationSeconds,
      });
    }

    state.currentThinkingState = null;
  }

  private scheduleCurrentThinkingRender(): Promise<void> {
    if (!this.pendingThinkingRenderPromise) {
      this.pendingThinkingRenderPromise = new Promise(resolve => {
        this.resolvePendingThinkingRender = resolve;
      });
    }

    this.scheduleThinkingRenderFrame();

    return this.pendingThinkingRenderPromise;
  }

  private scheduleThinkingRenderFrame(): void {
    if (
      this.pendingThinkingRenderPromise
      && this.pendingThinkingRenderFrame === null
      && !this.isThinkingRenderRunning
    ) {
      this.pendingThinkingRenderFrame = scheduleAnimationFrame(() => {
        this.pendingThinkingRenderFrame = null;
        if (!this.isStreamRenderDue(this.lastThinkingRenderAtMs, this.getThinkingRenderDoc())) {
          // Stay on the same rAF path and re-arm until the render is due.
          this.scheduleThinkingRenderFrame();
          return;
        }
        void this.renderPendingThinking();
      }, this.getThinkingRenderWindow());
    }
  }

  private async flushPendingThinkingRender(): Promise<void> {
    const pendingRender = this.pendingThinkingRenderPromise;
    if (!pendingRender) return;

    if (this.pendingThinkingRenderFrame !== null) {
      cancelScheduledAnimationFrame(this.pendingThinkingRenderFrame);
      this.pendingThinkingRenderFrame = null;
      void this.renderPendingThinking();
    }

    await pendingRender;
  }

  private async renderPendingThinking(): Promise<void> {
    if (this.isThinkingRenderRunning) return;
    this.isThinkingRenderRunning = true;
    const renderGeneration = this.thinkingRenderGeneration;

    const { state, renderer } = this.deps;
    const thinkingState = state.currentThinkingState;
    const content = thinkingState?.content ?? '';

    try {
      if (thinkingState) {
        this.lastThinkingRenderAtMs = performance.now();
        const options = this.getStreamingRenderOptions(content, { stripMemoryDirective: false });
        if (options) {
          await renderer.renderContent(thinkingState.contentEl, content, options);
        } else {
          await renderer.renderContent(thinkingState.contentEl, content);
        }
        if (renderGeneration === this.thinkingRenderGeneration) {
          this.scrollToBottom();
        }
      }
    } catch {
      // MessageRenderer owns user-visible render fallback; keep stream state moving.
    } finally {
      this.isThinkingRenderRunning = false;
    }

    if (renderGeneration !== this.thinkingRenderGeneration) {
      this.scheduleThinkingRenderFrame();
      return;
    }

    if (state.currentThinkingState === thinkingState && thinkingState && thinkingState.content !== content) {
      this.scheduleThinkingRenderFrame();
      return;
    }

    const resolve = this.resolvePendingThinkingRender;
    this.pendingThinkingRenderPromise = null;
    this.resolvePendingThinkingRender = null;
    resolve?.();
  }

  private cancelPendingThinkingRender(): void {
    this.thinkingRenderGeneration += 1;
    if (this.pendingThinkingRenderFrame !== null) {
      cancelScheduledAnimationFrame(this.pendingThinkingRenderFrame);
      this.pendingThinkingRenderFrame = null;
    }

    const resolve = this.resolvePendingThinkingRender;
    this.pendingThinkingRenderPromise = null;
    this.resolvePendingThinkingRender = null;
    resolve?.();
  }

  // ============================================
  // Subagent Tool Handling (via SubagentManager)
  // ============================================

  /** Delegates Agent tool_use to SubagentManager and updates message based on result. */
  private handleTaskToolUseViaManager(
    chunk: { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> },
    msg: ChatMessage
  ): void {
    const { state, subagentManager } = this.deps;
    this.ensureTaskToolCall(msg, chunk.id, chunk.input);

    const result = subagentManager.handleTaskToolUse(chunk.id, chunk.input, state.currentContentEl);

    switch (result.action) {
      case 'created_sync':
        this.recordSubagentInMessage(msg, result.subagentState.info, chunk.id);
        this.showThinkingIndicator();
        this.scrollToBottom();
        break;
      case 'created_async':
        this.recordSubagentInMessage(msg, result.info, chunk.id, 'async');
        this.showThinkingIndicator();
        this.scrollToBottom();
        break;
      case 'buffered':
        this.showThinkingIndicator();
        break;
      case 'label_updated':
        this.scrollToBottom();
        break;
    }
  }

  /** Renders a pending Agent tool call via SubagentManager and updates message. */
  private renderPendingTaskViaManager(toolId: string, msg: ChatMessage): void {
    const result = this.deps.subagentManager.renderPendingTask(toolId, this.deps.state.currentContentEl);
    if (!result) return;

    if (result.mode === 'sync') {
      this.recordSubagentInMessage(msg, result.subagentState.info, toolId);
    } else {
      this.recordSubagentInMessage(msg, result.info, toolId, 'async');
    }
  }

  /** Resolves a pending Agent tool call when its own tool_result arrives. */
  private renderPendingTaskFromTaskResultViaManager(
    chunk: { id: string; content: string; isError?: boolean; toolUseResult?: unknown },
    msg: ChatMessage
  ): void {
    const result = this.deps.subagentManager.renderPendingTaskFromTaskResult(
      chunk.id,
      chunk.content,
      chunk.isError || false,
      this.deps.state.currentContentEl,
      chunk.toolUseResult
    );
    if (!result) return;

    if (result.mode === 'sync') {
      this.recordSubagentInMessage(msg, result.subagentState.info, chunk.id);
    } else {
      this.recordSubagentInMessage(msg, result.info, chunk.id, 'async');
    }
  }

  private recordSubagentInMessage(
    msg: ChatMessage,
    info: SubagentInfo,
    toolId: string,
    mode?: 'async'
  ): void {
    const taskToolCall = this.ensureTaskToolCall(msg, toolId);
    this.applySubagentToTaskToolCall(taskToolCall, info);

    msg.contentBlocks = msg.contentBlocks || [];
    const existingBlock = msg.contentBlocks.find(
      block => block.type === 'subagent' && block.subagentId === toolId
    );
    if (existingBlock && mode && existingBlock.type === 'subagent') {
      existingBlock.mode = mode;
    } else if (!existingBlock) {
      msg.contentBlocks.push(mode
        ? { type: 'subagent', subagentId: toolId, mode }
        : { type: 'subagent', subagentId: toolId }
      );
    }
  }

  private async handleSubagentChunk(
    chunk: Extract<StreamChunk, { type: 'subagent_tool_use' | 'subagent_tool_result' }>,
    msg: ChatMessage,
  ): Promise<void> {
    const parentToolUseId = chunk.subagentId;
    const { subagentManager } = this.deps;

    // If parent Agent call is still pending, child chunk confirms it's sync - render now
    if (subagentManager.hasPendingTask(parentToolUseId)) {
      this.renderPendingTaskViaManager(parentToolUseId, msg);
    }

    const subagentState = subagentManager.getSyncSubagent(parentToolUseId);

    if (!subagentState) {
      return;
    }

    switch (chunk.type) {
      case 'subagent_tool_use': {
        const toolCall: ToolCallInfo = {
          id: chunk.id,
          name: chunk.name,
          input: chunk.input,
          status: 'running',
          isExpanded: false,
        };
        subagentManager.addSyncToolCall(parentToolUseId, toolCall);
        this.showThinkingIndicator();
        break;
      }

      case 'subagent_tool_result': {
        const toolCall = subagentState.info.toolCalls.find((tc: ToolCallInfo) => tc.id === chunk.id);
        if (toolCall) {
          const normalizedContent = this.normalizeToolResultContent(chunk.content);
          const isBlocked = isBlockedToolResult(normalizedContent, chunk.isError);
          toolCall.status = isBlocked ? 'blocked' : (chunk.isError ? 'error' : 'completed');
          toolCall.result = normalizedContent;
          subagentManager.updateSyncToolResult(parentToolUseId, chunk.id, toolCall);
        }
        break;
      }

      default:
        break;
    }

    this.scrollToBottom();
  }

  /** Finalizes a sync subagent when its Agent tool_result is received. */
  private finalizeSubagent(
    chunk: { type: 'tool_result'; id: string; content: string; isError?: boolean; toolUseResult?: unknown },
    msg: ChatMessage
  ): void {
    const isError = chunk.isError || false;
    const normalizedContent = this.normalizeToolResultContent(chunk.content);
    const finalized = this.deps.subagentManager.finalizeSyncSubagent(
      chunk.id, chunk.content, isError, chunk.toolUseResult
    );

    const extractedResult = finalized?.result ?? normalizedContent;

    const taskToolCall = this.ensureTaskToolCall(msg, chunk.id);
    taskToolCall.status = isError ? 'error' : 'completed';
    taskToolCall.result = extractedResult;
    if (taskToolCall.subagent) {
      taskToolCall.subagent.status = isError ? 'error' : 'completed';
      taskToolCall.subagent.result = extractedResult;
    }

    if (finalized) {
      this.applySubagentToTaskToolCall(taskToolCall, finalized);
    }

    this.showThinkingIndicator();
  }

  // ============================================
  // Async Subagent Handling
  // ============================================

  /** Handles TaskOutput tool_use (invisible, links to async subagent). */
  private handleAgentOutputToolUse(
    chunk: { type: 'tool_use'; id: string; name: string; input: Record<string, unknown> },
    _msg: ChatMessage
  ): void {
    const toolCall: ToolCallInfo = {
      id: chunk.id,
      name: chunk.name,
      input: chunk.input,
      status: 'running',
      isExpanded: false,
    };

    this.deps.subagentManager.handleAgentOutputToolUse(toolCall);

    // Show flavor text while waiting for TaskOutput result
    this.showThinkingIndicator();
  }

  private async handleAsyncTaskToolResult(
    chunk: { type: 'tool_result'; id: string; content: string; isError?: boolean; toolUseResult?: unknown }
  ): Promise<boolean> {
    const { subagentManager } = this.deps;
    if (
      !subagentManager.isPendingAsyncTask(chunk.id)
      && !subagentManager.getByTaskId(chunk.id)
    ) {
      return false;
    }

    subagentManager.handleTaskToolResult(chunk.id, chunk.content, chunk.isError, chunk.toolUseResult);
    await this.hydrateAsyncSubagentToolCalls(subagentManager.getByTaskId(chunk.id));
    return true;
  }

  /** Handles TaskOutput result to finalize async subagent. */
  private async handleAgentOutputToolResult(
    chunk: { type: 'tool_result'; id: string; content: string; isError?: boolean; toolUseResult?: unknown }
  ): Promise<boolean> {
    const { subagentManager } = this.deps;
    const isLinked = subagentManager.isLinkedAgentOutputTool(chunk.id);

    const handled = subagentManager.handleAgentOutputToolResult(
      chunk.id,
      chunk.content,
      chunk.isError || false,
      chunk.toolUseResult
    );

    await this.hydrateAsyncSubagentToolCalls(handled);

    return isLinked || handled !== undefined;
  }

  public async handleAsyncSubagentCompletion(
    completion: AsyncSubagentCompletion,
  ): Promise<boolean> {
    const handled = this.deps.subagentManager.handleAsyncSubagentCompletion(completion);

    await this.hydrateAsyncSubagentToolCalls(handled, completion.providerSessionId);
    if (handled) {
      this.showThinkingIndicator();
    }
    return handled !== undefined;
  }

  private async hydrateAsyncSubagentToolCalls(
    subagent: SubagentInfo | undefined,
    providerSessionId?: string,
  ): Promise<void> {
    if (!subagent) return;
    if (subagent.mode !== 'async') return;
    if (!subagent.agentId) return;

    const asyncStatus = subagent.asyncStatus ?? subagent.status;
    if (asyncStatus !== 'completed' && asyncStatus !== 'error') return;

    const runtime = this.deps.getAgentService?.();
    if (!runtime) return;
    const ownerSessionId = providerSessionId ?? runtime.getSessionId();
    if (!ownerSessionId || !this.ownsAsyncSubagent(subagent, runtime, ownerSessionId)) return;

    const { hasHydrated, finalResultHydrated, isCurrent } = await this.tryHydrateAsyncSubagent(
      subagent,
      runtime,
      ownerSessionId,
      true
    );
    if (!isCurrent) return;

    if (hasHydrated) {
      this.deps.subagentManager.refreshAsyncSubagent(subagent);
    }

    if (!finalResultHydrated) {
      this.scheduleAsyncSubagentResultRetry(subagent, runtime, ownerSessionId, 0);
    }
  }

  private async tryHydrateAsyncSubagent(
    subagent: SubagentInfo,
    runtime: ChatRuntime,
    providerSessionId: string,
    hydrateToolCalls: boolean
  ): Promise<{ hasHydrated: boolean; finalResultHydrated: boolean; isCurrent: boolean }> {
    let hasHydrated = false;
    let finalResultHydrated = false;

    if (hydrateToolCalls && !subagent.toolCalls?.length) {
      const recoveredToolCalls = await runtime.loadSubagentToolCalls?.(
        subagent.agentId || ''
      ) ?? [];
      if (!this.ownsAsyncSubagent(subagent, runtime, providerSessionId)) {
        return { hasHydrated: false, finalResultHydrated: false, isCurrent: false };
      }
      if (recoveredToolCalls.length > 0) {
        subagent.toolCalls = recoveredToolCalls.map((toolCall) => ({
          ...toolCall,
          input: { ...toolCall.input },
        }));
        hasHydrated = true;
      }
    }

    const recoveredFinalResult = await runtime.loadSubagentFinalResult?.(
      subagent.agentId || ''
    ) ?? null;
    if (!this.ownsAsyncSubagent(subagent, runtime, providerSessionId)) {
      return { hasHydrated: false, finalResultHydrated: false, isCurrent: false };
    }
    if (recoveredFinalResult && recoveredFinalResult.trim().length > 0) {
      finalResultHydrated = true;
      if (recoveredFinalResult !== subagent.result) {
        subagent.result = recoveredFinalResult;
        hasHydrated = true;
      }
    }

    return { hasHydrated, finalResultHydrated, isCurrent: true };
  }

  private ownsAsyncSubagent(
    subagent: SubagentInfo,
    runtime: ChatRuntime,
    providerSessionId: string,
  ): boolean {
    return this.deps.getAgentService?.() === runtime
      && runtime.getSessionId() === providerSessionId
      && this.deps.subagentManager.getByTaskId(subagent.id) === subagent;
  }

  private scheduleAsyncSubagentResultRetry(
    subagent: SubagentInfo,
    runtime: ChatRuntime,
    providerSessionId: string,
    attempt: number
  ): void {
    if (!subagent.agentId) return;
    if (attempt >= StreamController.ASYNC_SUBAGENT_RESULT_RETRY_DELAYS_MS.length) return;

    const delay = StreamController.ASYNC_SUBAGENT_RESULT_RETRY_DELAYS_MS[attempt];
    const ownerWindow = this.getMessagesWindow() ?? window;
    const scheduledRetry = { id: 0, ownerWindow };
    scheduledRetry.id = ownerWindow.setTimeout(() => {
      this.pendingAsyncSubagentRetryTimers.delete(scheduledRetry);
      // Avoid enqueueing old work after a tab or runtime has been recycled.
      if (!this.ownsAsyncSubagent(subagent, runtime, providerSessionId)) return;
      const work = () => this.retryAsyncSubagentResult(
        subagent,
        runtime,
        providerSessionId,
        attempt,
      );
      const pending = this.deps.enqueueBackgroundWork
        ? this.deps.enqueueBackgroundWork(work)
        : work();
      void pending?.catch(() => undefined);
    }, delay);
    this.pendingAsyncSubagentRetryTimers.add(scheduledRetry);
  }

  private cancelPendingAsyncSubagentRetries(): void {
    for (const { id, ownerWindow } of this.pendingAsyncSubagentRetryTimers) {
      ownerWindow.clearTimeout(id);
    }
    this.pendingAsyncSubagentRetryTimers.clear();
  }

  private async retryAsyncSubagentResult(
    subagent: SubagentInfo,
    runtime: ChatRuntime,
    providerSessionId: string,
    attempt: number
  ): Promise<void> {
    if (!subagent.agentId) return;
    if (!this.ownsAsyncSubagent(subagent, runtime, providerSessionId)) return;
    const asyncStatus = subagent.asyncStatus ?? subagent.status;
    if (asyncStatus !== 'completed' && asyncStatus !== 'error') return;

    const { hasHydrated, finalResultHydrated, isCurrent } = await this.tryHydrateAsyncSubagent(
      subagent,
      runtime,
      providerSessionId,
      false
    );
    if (!isCurrent) return;
    if (hasHydrated) {
      this.deps.subagentManager.refreshAsyncSubagent(subagent);
      await this.deps.persistConversation?.();
    }

    if (!finalResultHydrated) {
      this.scheduleAsyncSubagentResultRetry(
        subagent,
        runtime,
        providerSessionId,
        attempt + 1,
      );
    }
  }

  /** Callback from SubagentManager when async state changes. Updates messages only (DOM handled by manager). */
  onAsyncSubagentStateChange(subagent: SubagentInfo): void {
    this.updateSubagentInMessages(subagent);
    this.scrollToBottom();
  }

  private updateSubagentInMessages(subagent: SubagentInfo): void {
    const { state } = this.deps;
    for (let i = state.messages.length - 1; i >= 0; i--) {
      const msg = state.messages[i];
      if (msg.role !== 'assistant') continue;
      if (this.linkTaskToolCallToSubagent(msg, subagent)) {
        return;
      }
    }
  }

  private ensureTaskToolCall(
    msg: ChatMessage,
    toolId: string,
    input?: Record<string, unknown>
  ): ToolCallInfo {
    msg.toolCalls = msg.toolCalls || [];
    const existing = msg.toolCalls.find(
      tc => tc.id === toolId && isSubagentToolName(tc.name)
    );
    if (existing) {
      if (input && Object.keys(input).length > 0) {
        existing.input = { ...existing.input, ...input };
      }
      return existing;
    }

    const taskToolCall: ToolCallInfo = {
      id: toolId,
      name: TOOL_TASK,
      input: input ? { ...input } : {},
      status: 'running',
      isExpanded: false,
    };
    msg.toolCalls.push(taskToolCall);
    return taskToolCall;
  }

  private applySubagentToTaskToolCall(taskToolCall: ToolCallInfo, subagent: SubagentInfo): void {
    taskToolCall.subagent = subagent;
    if (subagent.status === 'completed') taskToolCall.status = 'completed';
    else if (subagent.status === 'error') taskToolCall.status = 'error';
    else taskToolCall.status = 'running';
    if (subagent.result !== undefined) {
      taskToolCall.result = subagent.result;
    }
  }

  private linkTaskToolCallToSubagent(msg: ChatMessage, subagent: SubagentInfo): boolean {
    const taskToolCall = msg.toolCalls?.find(
      tc => tc.id === subagent.id && isSubagentToolName(tc.name)
    );
    if (!taskToolCall) return false;
    this.applySubagentToTaskToolCall(taskToolCall, subagent);
    return true;
  }

  // ============================================
  // Thinking Indicator
  // ============================================

  /** Debounce delay before showing thinking indicator (ms). */
  private static readonly THINKING_INDICATOR_DELAY = 12000;
  private static readonly INDICATOR_DOTS_SIZE = 16;

  private getCurrentIndicatorDotState(): DotState {
    return resolveActiveTurnDotState(this.activeToolNames.values());
  }

  private syncThinkingDotsState(): void {
    if (!this.thinkingIndicatorDots || !this.deps.state.thinkingEl) return;
    this.thinkingIndicatorDots.setState(this.getCurrentIndicatorDotState());
  }

  private trackActiveToolDotState(toolId: string, toolName: string): void {
    this.activeToolNames.set(toolId, toolName);
    this.syncThinkingDotsState();
  }

  private releaseActiveToolDotState(toolId: string): void {
    if (this.activeToolNames.delete(toolId)) {
      this.syncThinkingDotsState();
    }
  }

  private mountThinkingIndicatorDots(thinkingEl: HTMLElement): void {
    this.destroyThinkingIndicatorDots();
    const doc = (thinkingEl as { ownerDocument?: Document | null }).ownerDocument ?? getActiveDocument();
    if (!doc || typeof doc.createElementNS !== 'function') {
      return;
    }
    const dotsHost = thinkingEl.createSpan({
      cls: 'claudian-plus-thinking-dots claudian-plus-thinking-dots--active claudian-plus-thinking-indicator-dots',
      attr: { 'aria-hidden': 'true' },
    });
    this.thinkingIndicatorDots = new CornerDots(dotsHost, {
      state: this.getCurrentIndicatorDotState(),
      size: StreamController.INDICATOR_DOTS_SIZE,
    });
  }

  private destroyThinkingIndicatorDots(): void {
    if (!this.thinkingIndicatorDots) return;
    this.thinkingIndicatorDots.destroy();
    this.thinkingIndicatorDots = null;
  }

  /**
   * Schedules showing the thinking indicator after a delay.
   * If content arrives before the delay, the indicator won't show.
   * This prevents the indicator from appearing during active streaming.
   * Note: Flavor text is hidden when model thinking block is active (thinking takes priority).
   */
  showThinkingIndicator(overrideText?: string, overrideCls?: string): void {
    const { state } = this.deps;

    // Early return if no content element
    if (!state.currentContentEl) return;

    // Clear any existing timeout
    if (state.thinkingIndicatorTimeout !== null) {
      const timerWindow = state.currentContentEl.ownerDocument.defaultView ?? window;
      state.clearThinkingIndicatorTimeout(timerWindow);
    }

    // Don't show flavor text while model thinking block is active
    if (state.currentThinkingState) {
      return;
    }

    // If indicator already exists, just re-append it to the bottom
    if (state.thinkingEl) {
      state.currentContentEl.appendChild(state.thinkingEl);
      this.syncThinkingDotsState();
      this.deps.updateQueueIndicator();
      return;
    }

    // Schedule showing the indicator after a delay
    const timerWindow = state.currentContentEl.ownerDocument.defaultView ?? window;
    state.setThinkingIndicatorTimeout(timerWindow.setTimeout(() => {
      state.setThinkingIndicatorTimeout(null, null);
      // Double-check we still have a content element, no indicator exists, and no thinking block
      if (!state.currentContentEl || state.thinkingEl || state.currentThinkingState) return;

      const cls = overrideCls
        ? `claudian-plus-thinking ${overrideCls}`
        : 'claudian-plus-thinking';
      state.thinkingEl = state.currentContentEl.createDiv({ cls });
      const text = overrideText || FLAVOR_TEXTS[Math.floor(Math.random() * FLAVOR_TEXTS.length)];
      state.thinkingEl.createSpan({ text });

      // Create timer span with initial value
      const timerSpan = state.thinkingEl.createSpan({ cls: 'claudian-plus-thinking-hint' });
      this.mountThinkingIndicatorDots(state.thinkingEl);
      const updateTimer = () => {
        if (state.responseStartTime === null) return;
        // Check if element is still connected to DOM (prevents orphaned interval updates)
        if (!timerSpan.isConnected) {
          if (state.flavorTimerInterval !== null) {
            state.clearFlavorTimerInterval();
          }
          return;
        }
        const elapsedSeconds = Math.floor((performance.now() - state.responseStartTime) / 1000);
        timerSpan.setText(` (esc to interrupt · ${formatDurationMmSs(elapsedSeconds)})`);
      };
      updateTimer(); // Initial update

      // Start interval to update timer every second
      if (state.flavorTimerInterval !== null) {
        state.clearFlavorTimerInterval();
      }
      const thinkingWindow = state.currentContentEl.ownerDocument.defaultView ?? timerWindow;
      state.setFlavorTimerInterval(thinkingWindow.setInterval(updateTimer, 1000), thinkingWindow);

    }, StreamController.THINKING_INDICATOR_DELAY), timerWindow);
  }

  /** Hides the thinking indicator and cancels any pending show timeout. */
  hideThinkingIndicator(): void {
    const { state } = this.deps;

    // Cancel any pending show timeout
    if (state.thinkingIndicatorTimeout !== null) {
      const activeWindow = this.deps.getMessagesEl().ownerDocument.defaultView ?? window;
      state.clearThinkingIndicatorTimeout(activeWindow);
    }

    // Clear timer interval (but preserve responseStartTime for duration capture)
    state.clearFlavorTimerInterval();
    this.destroyThinkingIndicatorDots();

    if (state.thinkingEl) {
      state.thinkingEl.remove();
      state.thinkingEl = null;
    }
  }

  // ============================================
  // Compact Boundary
  // ============================================

  private renderCompactBoundary(): void {
    const { state } = this.deps;
    if (!state.currentContentEl) return;
    this.hideThinkingIndicator();
    const el = state.currentContentEl.createDiv({ cls: 'claudian-plus-compact-boundary' });
    el.createSpan({ cls: 'claudian-plus-compact-boundary-label', text: 'Conversation compacted' });
    this.scrollToBottom();
  }

  // ============================================
  // Utilities
  // ============================================

  /**
   * Nudges Obsidian's vault after a Write/Edit/NotebookEdit so the file tree
   * refreshes. Direct `fs` writes bypass the Vault API, and macOS + iCloud
   * FSWatcher often misses the event.
   */
  private notifyVaultFileChange(input: Record<string, unknown>): void {
    const rawPathValue = input.file_path ?? input.notebook_path;
    const rawPath = typeof rawPathValue === 'string' ? rawPathValue : undefined;
    const vaultPath = getVaultPath(this.deps.plugin.app);
    const relativePath = normalizePathForVault(rawPath, vaultPath);
    if (!relativePath || relativePath.startsWith('/')) return;

    window.setTimeout(() => {
      const { vault } = this.deps.plugin.app;
      const file = vault.getAbstractFileByPath(relativePath);
      if (file instanceof TFile) {
        // Existing file — tell listeners the content changed
        vault.trigger('modify', file);
      } else {
        // New file — scan parent directory so Obsidian discovers it
        const parentDir = relativePath.includes('/')
          ? relativePath.substring(0, relativePath.lastIndexOf('/'))
          : '';
        vault.adapter.list(parentDir).catch(() => { /* ignore */ });
      }
    }, 200);
  }

  /** Refreshes vault for each file path in an apply_patch changes array or patch text. */
  private notifyApplyPatchFileChanges(input: Record<string, unknown>): void {
    const notified = new Set<string>();

    // Legacy changes array
    const changes = input.changes;
    if (Array.isArray(changes)) {
      for (const change of changes) {
        if (change && typeof change === 'object' && !Array.isArray(change)) {
          const changeRecord = change as Record<string, unknown>;
          if (typeof changeRecord.path === 'string') {
            notified.add(changeRecord.path);
            this.notifyVaultFileChange({ file_path: changeRecord.path });
          }
        }
      }
    }

    // Parse file paths from patch text markers (current custom_tool_call format)
    const patchText = typeof input.patch === 'string' ? input.patch : '';
    if (patchText) {
      for (const match of patchText.matchAll(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm)) {
        const filePath = match[1]?.trim();
        if (filePath && !notified.has(filePath)) {
          this.notifyVaultFileChange({ file_path: filePath });
        }
      }
    }
  }

  /** Scrolls messages to bottom if auto-scroll is enabled. */
  private scrollToBottom(): void {
    if (this.pendingScrollFrame !== null) return;

    this.pendingScrollFrame = scheduleAnimationFrame(() => {
      this.pendingScrollFrame = null;
      this.applyScrollToBottom();
    }, this.getMessagesWindow());
  }

  private applyScrollToBottom(): void {
    const { state, plugin } = this.deps;
    if (!(plugin.settings.enableAutoScroll ?? true)) return;
    if (!state.autoScrollEnabled) return;

    const messagesEl = this.deps.getMessagesEl();
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  private cancelPendingScroll(): void {
    if (this.pendingScrollFrame === null) return;

    cancelScheduledAnimationFrame(this.pendingScrollFrame);
    this.pendingScrollFrame = null;
  }

  private getMessagesWindow(): Window | null {
    return this.deps.getMessagesEl().ownerDocument.defaultView ?? null;
  }

  private getStreamingRenderWindow(): Window | null {
    const { state } = this.deps;
    return state.currentTextEl?.ownerDocument?.defaultView
      ?? state.currentContentEl?.ownerDocument?.defaultView
      ?? this.getMessagesWindow();
  }

  private getThinkingRenderWindow(): Window | null {
    const { state } = this.deps;
    return state.currentThinkingState?.contentEl.ownerDocument?.defaultView
      ?? state.currentContentEl?.ownerDocument?.defaultView
      ?? this.getMessagesWindow();
  }

  resetStreamingState(): void {
    const { state } = this.deps;
    this.activeToolNames.clear();
    this.cancelPendingTextRender();
    this.cancelPendingThinkingRender();
    this.lastTextRenderAtMs = Number.NEGATIVE_INFINITY;
    this.lastThinkingRenderAtMs = Number.NEGATIVE_INFINITY;
    this.cancelPendingToolOutputRenders();
    this.cancelPendingScroll();
    this.cancelPendingAsyncSubagentRetries();
    this.hideThinkingIndicator();
    this.finalizeActiveToolGroup();
    state.currentContentEl = null;
    state.currentTextEl = null;
    state.currentTextContent = '';
    state.currentThinkingState = null;
    this.deps.subagentManager.resetStreamingState();
    state.pendingTools.clear();
    // Reset response timer (duration already captured at this point)
    state.responseStartTime = null;
  }
}
