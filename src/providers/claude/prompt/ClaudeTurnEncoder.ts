import { formatAmbientContextXml } from '../../../core/context/ambientFormatter';
import type { McpServerManager } from '../../../core/mcp/McpServerManager';
import { isCompactCommand } from '../../../core/runtime/compactCommand';
import type { ChatTurnRequest, PreparedChatTurn } from '../../../core/runtime/types';
import { appendBrowserContext } from '../../../utils/browser';
import { appendCanvasContext } from '../../../utils/canvas';
import { appendCurrentNote } from '../../../utils/context';
import { appendEditorContext } from '../../../utils/editor';

export function encodeClaudeTurn(
  request: ChatTurnRequest,
  mcpManager: Pick<McpServerManager, 'extractMentions' | 'transformMentions'>,
): PreparedChatTurn {
  const isCompact = isCompactCommand(request.text);

  let persistedContent = request.text;
  if (!isCompact) {
    if (request.currentNotePath) {
      persistedContent = appendCurrentNote(persistedContent, request.currentNotePath);
    }

    if (request.editorSelection) {
      persistedContent = appendEditorContext(persistedContent, request.editorSelection);
    }

    if (request.browserSelection) {
      persistedContent = appendBrowserContext(persistedContent, request.browserSelection);
    }

    if (request.canvasSelection) {
      persistedContent = appendCanvasContext(persistedContent, request.canvasSelection);
    }
  }

  const mcpMentions = mcpManager.extractMentions(persistedContent);
  let prompt = mcpManager.transformMentions(persistedContent);

  if (!isCompact && request.ambientContext) {
    const ambientXml = formatAmbientContextXml(request.ambientContext, {
      ...request.ambientBudgets,
      unchanged: request.ambientUnchanged,
    });
    if (ambientXml) {
      prompt = prompt ? `${prompt}\n\n${ambientXml}` : ambientXml;
    }
  }

  return {
    request,
    persistedContent,
    prompt,
    isCompact,
    mcpMentions,
  };
}
