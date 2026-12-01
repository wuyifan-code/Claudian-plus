/**
 * Parses and strips hidden `claudian-memory` fenced directives from assistant text.
 *
 * The directive travels inside a ```claudian-memory fenced block at the end of
 * an assistant message so all 7 providers support it uniformly over plain text,
 * surviving history replay without breaking markdown rendering or re-executing
 * writes when a saved transcript is loaded.
 */

export type MemoryDirectiveOp =
  | { action: 'add'; section: string; content: string }
  | { action: 'replace'; match: string; section?: string; content: string }
  | { action: 'remove'; match: string };

export interface StripMemoryFencesOptions {
  /** When true, also hides incomplete trailing opening lines during live streaming. */
  streaming?: boolean;
}

const MAX_OPS_PER_TURN = 10;
const MAX_OP_CONTENT_CHARS = 500;
const MAX_OP_SECTION_CHARS = 80;
const MAX_OP_MATCH_CHARS = 200;
const DEFAULT_SECTION = 'User Preferences';

const ANY_OPEN_FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})[ \t]*([\w.+-]*)/;
const MEMORY_OPEN_FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})[ \t]*claudian-memory[ \t]*$/i;
const CLOSE_FENCE_PATTERN = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const STREAMING_PARTIAL_OPEN_PATTERN = /^ {0,3}(?:`{3,}|~{3,})[ \t]*claudian-(?:m(?:e(?:m(?:o(?:r(?:y)?)?)?)?)?)?[ \t]*$/i;

interface MemoryFenceSplitResult {
  visibleMarkdown: string;
  memoryBlocks: string[];
  hadMemoryFence: boolean;
}

function isClosingFence(line: string, fenceChar: string, fenceLength: number): boolean {
  const match = CLOSE_FENCE_PATTERN.exec(line);
  if (!match) return false;
  const marker = match[1] ?? '';
  return marker[0] === fenceChar && marker.length >= fenceLength;
}

function normalizeSingleLine(text: unknown, maxLen: number): string {
  if (typeof text !== 'string') return '';
  return text.replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function splitAndCollectMemoryFences(
  markdown: string,
  options: StripMemoryFencesOptions = {},
): MemoryFenceSplitResult {
  if (!markdown) {
    return { visibleMarkdown: markdown, memoryBlocks: [], hadMemoryFence: false };
  }

  const lower = markdown.toLowerCase();
  const mightContain = lower.includes('claudian-memory')
    || (options.streaming === true && lower.includes('claudian-'));
  if (!mightContain) {
    return { visibleMarkdown: markdown, memoryBlocks: [], hadMemoryFence: false };
  }

  const lines = markdown.split('\n');
  const visibleLines: string[] = [];
  const memoryBlocks: string[] = [];

  type Mode = 'text' | 'fence' | 'memory';
  let mode: Mode = 'text';
  let fenceChar = '';
  let fenceLength = 0;
  let memoryLines: string[] = [];
  let hadMemoryFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const isLastLine = i === lines.length - 1;

    if (mode === 'fence') {
      visibleLines.push(line);
      if (isClosingFence(line, fenceChar, fenceLength)) {
        mode = 'text';
      }
      continue;
    }

    if (mode === 'memory') {
      if (isClosingFence(line, fenceChar, fenceLength)) {
        memoryBlocks.push(memoryLines.join('\n'));
        memoryLines = [];
        mode = 'text';
      } else {
        memoryLines.push(line);
      }
      continue;
    }

    const memMatch = MEMORY_OPEN_FENCE_PATTERN.exec(line);
    if (memMatch) {
      hadMemoryFence = true;
      const marker = memMatch[1] ?? '```';
      fenceChar = marker[0] ?? '`';
      fenceLength = marker.length;
      memoryLines = [];
      mode = 'memory';
      continue;
    }

    if (options.streaming === true && isLastLine && STREAMING_PARTIAL_OPEN_PATTERN.test(line)) {
      hadMemoryFence = true;
      continue;
    }

    const openMatch = ANY_OPEN_FENCE_PATTERN.exec(line);
    if (openMatch) {
      const marker = openMatch[1] ?? '```';
      fenceChar = marker[0] ?? '`';
      fenceLength = marker.length;
      mode = 'fence';
      visibleLines.push(line);
      continue;
    }

    visibleLines.push(line);
  }

  if (mode === 'memory' && memoryLines.length > 0 && options.streaming !== true) {
    memoryBlocks.push(memoryLines.join('\n'));
  }

  if (!hadMemoryFence) {
    return { visibleMarkdown: markdown, memoryBlocks: [], hadMemoryFence: false };
  }

  // Collapse excess trailing whitespace left behind where the fence was removed.
  const collapsed = visibleLines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd();
  return {
    visibleMarkdown: collapsed,
    memoryBlocks,
    hadMemoryFence: true,
  };
}

/**
 * Strips all `claudian-memory` fences from `markdown` while keeping ordinary
 * markdown and code blocks intact.
 */
export function stripMemoryFences(
  markdown: string,
  options: StripMemoryFencesOptions = {},
): string {
  return splitAndCollectMemoryFences(markdown, options).visibleMarkdown;
}

/**
 * Extracts validated memory directive operations from closed (or complete
 * trailing) `claudian-memory` blocks in assistant markdown.
 */
export function extractMemoryOperations(markdown: string): MemoryDirectiveOp[] {
  const { memoryBlocks } = splitAndCollectMemoryFences(markdown, { streaming: false });
  if (memoryBlocks.length === 0) {
    return [];
  }

  const ops: MemoryDirectiveOp[] = [];
  for (const rawBlock of memoryBlocks) {
    const trimmed = rawBlock.trim();
    if (!trimmed) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      continue;
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      continue;
    }
    const rawOps = (parsed as { ops?: unknown }).ops;
    if (!Array.isArray(rawOps)) {
      continue;
    }

    for (const item of rawOps) {
      if (ops.length >= MAX_OPS_PER_TURN) break;
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;

      const record = item as Record<string, unknown>;
      const action = typeof record.action === 'string' ? record.action.trim().toLowerCase() : '';

      if (action === 'add') {
        const content = normalizeSingleLine(record.content, MAX_OP_CONTENT_CHARS);
        if (!content) continue;
        const section = normalizeSingleLine(record.section, MAX_OP_SECTION_CHARS) || DEFAULT_SECTION;
        ops.push({ action: 'add', section, content });
      } else if (action === 'replace') {
        const match = normalizeSingleLine(record.match, MAX_OP_MATCH_CHARS);
        const content = normalizeSingleLine(record.content, MAX_OP_CONTENT_CHARS);
        if (!match || !content) continue;
        const section = normalizeSingleLine(record.section, MAX_OP_SECTION_CHARS);
        ops.push({
          action: 'replace',
          match,
          ...(section ? { section } : {}),
          content,
        });
      } else if (action === 'remove') {
        const match = normalizeSingleLine(record.match, MAX_OP_MATCH_CHARS);
        if (!match) continue;
        ops.push({ action: 'remove', match });
      }
    }
  }

  return ops;
}
