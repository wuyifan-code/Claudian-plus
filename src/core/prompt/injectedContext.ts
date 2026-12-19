/**
 * Shared removal of prompt-injected reference material from user-visible text.
 *
 * Initial session appendices (memory and, for providers without a session-level
 * system prompt channel, generative UI response-format guidance) and mid-session
 * memory deltas travel inside a `<system_context>` block prepended to the user
 * turn so dynamic updates never alter cached system prompt keys. Whatever the
 * transport stores is later echoed back as a user message or replayed from
 * native history, so every visible copy is stripped uniformly here.
 */

// The client separates the block from the user's prompt with one blank line;
// consuming it with the block avoids leaving a doubled newline mid-text.
const SYSTEM_CONTEXT_BLOCK = /<system_context>[\s\S]*?<\/system_context>(?:[ \t]*\r?\n){0,2}/gi;

/**
 * Removes injected `<system_context>` blocks, keeping the user's own prompt.
 * Matching is case-insensitive and tolerant of the CRLF newline a Windows
 * process may have written into the session file.
 */
export function stripInjectedPromptContext(text: string): string {
  if (!text.includes('<')) {
    return text;
  }
  return text.replace(SYSTEM_CONTEXT_BLOCK, '').trimStart();
}

/** Whether the text still carries an injected context block. */
export function hasInjectedPromptContext(text: string): boolean {
  return /<system_context>/i.test(text);
}

/** Formats non-empty appendices inside `<system_context>` tags, or null if empty. */
export function formatSystemContextBlock(
  appendices: readonly (string | null | undefined)[],
): string | null {
  const body = appendices
    .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    .map((value) => value.trim())
    .join('\n\n');
  if (!body) {
    return null;
  }
  return `<system_context>\n${body}\n</system_context>`;
}

/**
 * Prepends non-empty appendices wrapped in `<system_context>` before `prompt`.
 * Used across all providers so dynamic per-turn context never alters the
 * cached system prompt key and is stripped uniformly on replay.
 */
export function prependSystemContext(
  prompt: string,
  appendices: readonly (string | null | undefined)[],
): string {
  const block = formatSystemContextBlock(appendices);
  if (!block) {
    return prompt;
  }
  return prompt ? `${block}\n\n${prompt}` : block;
}
