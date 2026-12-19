/**
 * Pure prompt builders and frontmatter tag helpers for Obsidian note commands.
 */

export function buildSummarizeNotePrompt(noteTitle: string): string {
  return [
    `Summarize the note "${noteTitle}" concisely in 3-5 bullet points matching the note's primary language.`,
    'Highlight core takeaways, key decisions, and actionable next steps.',
    'Optionally end with a one-sentence YAML `summary:` suggestion the author can copy into frontmatter.',
  ].join(' ');
}

export function buildSuggestTagsPrompt(noteTitle: string): string {
  return [
    `Analyze the note "${noteTitle}" and suggest 5-8 concise, relevant tags matching the note's language and existing vault terminology.`,
    'Present them as `#tag` items plus a ready-to-paste YAML `tags:` list block so they can be added directly to frontmatter.',
  ].join(' ');
}

export function buildCreateMocPrompt(topic: string): string {
  return [
    `Create a structured Map of Content (MOC) for the topic "${topic}" in the same language as the topic.`,
    'Search my vault for related notes, organize them into clear thematic sections with `[[wikilinks]]` and concise 1-line summaries, and note any gaps.',
  ].join(' ');
}

/**
 * Parses comma/whitespace-separated tag input, strips leading `#`, and
 * removes case-insensitive duplicates while preserving first-seen casing.
 */
export function parseTagInput(raw: string): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];

  for (const part of raw.split(/[\s,，;；]+/)) {
    const cleaned = part.trim().replace(/^#+/, '');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(cleaned);
  }

  return tags;
}

/**
 * Merges newly supplied tags into an existing Obsidian frontmatter `tags` field
 * (array, scalar string, or missing) without dropping existing tags.
 */
export function mergeTagsIntoFrontmatter(
  existingTags: unknown,
  newTags: readonly string[],
): string[] {
  const existingList = Array.isArray(existingTags)
    ? existingTags.filter((item): item is string => typeof item === 'string')
    : (typeof existingTags === 'string' && existingTags.trim() ? [existingTags] : []);

  const merged: string[] = [];
  const seen = new Set<string>();

  for (const candidate of [...existingList, ...newTags]) {
    const cleaned = candidate.trim().replace(/^#+/, '');
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(cleaned);
  }

  return merged;
}
