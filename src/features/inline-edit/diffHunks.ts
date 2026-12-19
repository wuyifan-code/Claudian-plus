import type { DiffLine } from '../../core/types/diff';

export interface InlineEditDiffHunk {
  id: string;
  index: number;
  deletedLines: string[];
  insertedLines: string[];
}

export type InlineEditDiffSegment =
  | { kind: 'equal'; lines: string[] }
  | { kind: 'hunk'; hunk: InlineEditDiffHunk };

/**
 * Groups flat line-diff output into alternating unchanged blocks and
 * interactive change hunks so users can keep or skip each change block.
 */
export function groupDiffHunks(diffLines: readonly DiffLine[]): InlineEditDiffSegment[] {
  const segments: InlineEditDiffSegment[] = [];
  let equalLines: string[] = [];
  let activeDeleted: string[] = [];
  let activeInserted: string[] = [];
  let hunkIndex = 0;

  const flushEqual = () => {
    if (equalLines.length > 0) {
      segments.push({ kind: 'equal', lines: equalLines });
      equalLines = [];
    }
  };

  const flushHunk = () => {
    if (activeDeleted.length > 0 || activeInserted.length > 0) {
      const index = hunkIndex;
      hunkIndex += 1;
      segments.push({
        kind: 'hunk',
        hunk: {
          id: `hunk-${index}`,
          index,
          deletedLines: activeDeleted,
          insertedLines: activeInserted,
        },
      });
      activeDeleted = [];
      activeInserted = [];
    }
  };

  for (const line of diffLines) {
    if (line.type === 'equal') {
      flushHunk();
      equalLines.push(line.text);
    } else if (line.type === 'delete') {
      flushEqual();
      activeDeleted.push(line.text);
    } else {
      flushEqual();
      activeInserted.push(line.text);
    }
  }

  flushEqual();
  flushHunk();
  return segments;
}

/**
 * Reconstructs replacement text by applying inserted lines for accepted hunks
 * and preserving original deleted lines for skipped hunks.
 */
export function buildPartialReplacement(
  segments: readonly InlineEditDiffSegment[],
  acceptedHunkIds: ReadonlySet<string>,
): string {
  const out: string[] = [];
  for (const segment of segments) {
    if (segment.kind === 'equal') {
      out.push(...segment.lines);
    } else if (acceptedHunkIds.has(segment.hunk.id)) {
      out.push(...segment.hunk.insertedLines);
    } else {
      out.push(...segment.hunk.deletedLines);
    }
  }
  return out.join('\n');
}
