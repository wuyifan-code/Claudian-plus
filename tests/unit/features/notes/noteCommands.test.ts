import {
  buildCreateMocPrompt,
  buildSuggestTagsPrompt,
  buildSummarizeNotePrompt,
  mergeTagsIntoFrontmatter,
  parseTagInput,
} from '@/features/notes/noteCommands';

describe('noteCommands helpers', () => {
  it('builds language-adaptive prompts for note summarize, suggest-tags, and MOC', () => {
    expect(buildSummarizeNotePrompt('Project Notes')).toContain('Project Notes');
    expect(buildSuggestTagsPrompt('Project Notes')).toContain('frontmatter');
    expect(buildCreateMocPrompt('分布式系统')).toContain('[[wikilinks]]');
  });

  it('parses and deduplicates tags case-insensitively and merges into frontmatter', () => {
    expect(parseTagInput('#Research, research, #obsidian  notes')).toEqual([
      'Research',
      'obsidian',
      'notes',
    ]);

    expect(mergeTagsIntoFrontmatter(['existing', '#Alpha'], ['alpha', 'beta'])).toEqual([
      'existing',
      'Alpha',
      'beta',
    ]);

    expect(mergeTagsIntoFrontmatter('single', ['two'])).toEqual(['single', 'two']);
    expect(mergeTagsIntoFrontmatter(undefined, ['tagA'])).toEqual(['tagA']);
  });
});
