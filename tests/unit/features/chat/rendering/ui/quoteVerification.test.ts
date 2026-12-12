import {
  findVerbatimExcerptLocation,
  normalizeNoteLinktext,
} from '@/features/chat/rendering/ui/quoteVerification';

describe('normalizeNoteLinktext', () => {
  it('accepts plain note names and relative paths', () => {
    expect(normalizeNoteLinktext('Reading Notes')).toBe('Reading Notes');
    expect(normalizeNoteLinktext('  Folder/Note.md  ')).toBe('Folder/Note.md');
  });

  it('unwraps wikilink syntax with headings, blocks, or aliases', () => {
    expect(normalizeNoteLinktext('[[Notes/Energy Plan]]')).toBe('Notes/Energy Plan');
    expect(normalizeNoteLinktext('[[Notes/Energy Plan#Summary|Energy]]')).toBe('Notes/Energy Plan');
    expect(normalizeNoteLinktext('[[Notes/Energy Plan^block1]]')).toBe('Notes/Energy Plan');
  });

  it('rejects external URIs and empty strings', () => {
    expect(normalizeNoteLinktext('')).toBeNull();
    expect(normalizeNoteLinktext('   ')).toBeNull();
    expect(normalizeNoteLinktext('https://example.com/paper')).toBeNull();
    expect(normalizeNoteLinktext('http://localhost:3000')).toBeNull();
    expect(normalizeNoteLinktext('obsidian://open?vault=x')).toBeNull();
  });
});

describe('findVerbatimExcerptLocation', () => {
  it('returns 1-based line ranges for single-line and multi-line verbatim excerpts', () => {
    const note = [
      '# Meeting Notes',
      '',
      'First observation.',
      'Second observation spans',
      'two consecutive lines.',
      'Closing remark.',
    ].join('\r\n');

    expect(findVerbatimExcerptLocation(note, 'First observation.')).toEqual({
      firstLine: 3,
      lastLine: 3,
    });
    expect(findVerbatimExcerptLocation(note, 'Second observation spans\ntwo consecutive lines.')).toEqual({
      firstLine: 4,
      lastLine: 5,
    });
  });

  it('returns null when the quote is missing, paraphrased, or blank', () => {
    const note = 'Exact line in the note.';
    expect(findVerbatimExcerptLocation(note, 'Paraphrased line in the note.')).toBeNull();
    expect(findVerbatimExcerptLocation(note, '   ')).toBeNull();
    expect(findVerbatimExcerptLocation(note, '')).toBeNull();
  });
});
