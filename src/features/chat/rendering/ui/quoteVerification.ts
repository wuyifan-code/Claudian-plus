/**
 * Verifies verbatim excerpts cited against Obsidian vault notes and resolves
 * 1-based line ranges so users can jump straight to the underlying source.
 */

export interface ExcerptLocation {
  firstLine: number;
  lastLine: number;
}

const URI_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Extracts a vault linktext from a citation string, or returns null when the
 * citation is blank or clearly an external URI.
 */
export function normalizeNoteLinktext(cite: string): string | null {
  const trimmed = cite.trim();
  if (trimmed.length === 0 || URI_SCHEME.test(trimmed)) return null;

  if (trimmed.startsWith('[[') && trimmed.endsWith(']]')) {
    const inner = trimmed.slice(2, -2).trim();
    const withoutAlias = (inner.split('|')[0] ?? '').trim();
    const target = (withoutAlias.split(/[#^]/)[0] ?? '').trim();
    return target.length > 0 && !URI_SCHEME.test(target) ? target : null;
  }

  return trimmed;
}

/**
 * Checks whether `quote` appears verbatim inside `sourceText` (normalizing CRLF
 * line endings) and returns its 1-based line span when found.
 */
export function findVerbatimExcerptLocation(
  sourceText: string,
  quote: string,
): ExcerptLocation | null {
  const normalizedQuote = quote.replace(/\r\n?|\n/g, '\n');
  if (normalizedQuote.trim().length === 0) return null;

  const normalizedSource = sourceText.replace(/\r\n?|\n/g, '\n');
  const start = normalizedSource.indexOf(normalizedQuote);
  if (start === -1) return null;

  const firstLine = normalizedSource.slice(0, start).split('\n').length;
  const lastLine = firstLine + normalizedQuote.split('\n').length - 1;
  return { firstLine, lastLine };
}
