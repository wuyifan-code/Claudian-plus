import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { HomeFileAdapter } from '../storage/HomeFileAdapter';
import type { MemoryDirectiveOp } from './memoryFence';

export const DEFAULT_GLOBAL_MEMORY_PATH = '.claudian-plus/MEMORY.md';
export const DEFAULT_GLOBAL_MEMORY_BACKUP_PATH = '.claudian-plus/MEMORY.md.bak';
export const DEFAULT_GLOBAL_MEMORY_MAX_LINES = 200;
export const DEFAULT_GLOBAL_MEMORY_MAX_CHARS = 6000;

export interface GlobalMemoryFileStat {
  mtimeMs: number;
  size: number;
}

export interface GlobalMemoryStorageAdapter {
  exists(p: string): Promise<boolean>;
  read(p: string): Promise<string>;
  write(p: string, content: string): Promise<void>;
  delete(p: string): Promise<void>;
  stat(p: string): Promise<GlobalMemoryFileStat | null>;
}

export interface GlobalMemorySnapshot {
  content: string;
  totalLines: number;
  keptLines: number;
  truncated: boolean;
  entryCount: number;
}

export interface GlobalMemoryApplyResult {
  changed: boolean;
  appliedOps: MemoryDirectiveOp[];
  previousContent: string | null;
  newContent: string;
}

interface MemorySection {
  title: string;
  lines: string[];
}

interface ParsedMemoryDocument {
  headerLines: string[];
  sections: MemorySection[];
}

const DEFAULT_HEADER = '# Global Memory';
const DEFAULT_SECTION_TITLE = 'User Preferences';

export function createHomeMemoryStorage(root: string = os.homedir()): GlobalMemoryStorageAdapter {
  const adapter = new HomeFileAdapter(root);
  return {
    exists: (p) => adapter.exists(p),
    read: (p) => adapter.read(p),
    write: (p, content) => adapter.write(p, content),
    delete: (p) => adapter.delete(p),
    stat: async (p) => {
      try {
        const stats = await fs.promises.stat(path.join(root, p));
        return { mtimeMs: stats.mtimeMs, size: stats.size };
      } catch {
        return null;
      }
    },
  };
}

function stripBulletPrefix(line: string): string {
  return line.replace(/^\s*[-*]\s+/, '').trim();
}

function isBulletLine(line: string): boolean {
  return /^\s*[-*]\s+\S/.test(line);
}

function normalizeForDedupe(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function parseMemoryDocument(raw: string): ParsedMemoryDocument {
  const normalized = raw.replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const headerLines: string[] = [];
  const sections: MemorySection[] = [];
  let currentSection: MemorySection | null = null;

  for (const line of lines) {
    const headingMatch = /^##\s+(.+)$/.exec(line);
    if (headingMatch) {
      const title = headingMatch[1]?.trim() || DEFAULT_SECTION_TITLE;
      currentSection = { title, lines: [] };
      sections.push(currentSection);
      continue;
    }

    if (currentSection) {
      currentSection.lines.push(line);
    } else {
      headerLines.push(line);
    }
  }

  // Trim trailing blank lines in header and each section
  while (headerLines.length > 0 && headerLines[headerLines.length - 1]?.trim() === '') {
    headerLines.pop();
  }
  for (const section of sections) {
    while (section.lines.length > 0 && section.lines[0]?.trim() === '') {
      section.lines.shift();
    }
    while (section.lines.length > 0 && section.lines[section.lines.length - 1]?.trim() === '') {
      section.lines.pop();
    }
  }

  // If the file had bare bullets outside any ## heading, move them to General
  const orphanBullets: string[] = [];
  const keptHeader: string[] = [];
  for (const line of headerLines) {
    if (isBulletLine(line)) {
      orphanBullets.push(line);
    } else {
      keptHeader.push(line);
    }
  }
  if (orphanBullets.length > 0) {
    const general = sections.find(s => s.title.toLowerCase() === DEFAULT_SECTION_TITLE.toLowerCase());
    if (general) {
      general.lines.push(...orphanBullets);
    } else {
      sections.unshift({ title: DEFAULT_SECTION_TITLE, lines: orphanBullets });
    }
  }

  return {
    headerLines: keptHeader.length > 0 ? keptHeader : [DEFAULT_HEADER],
    sections: sections.filter(s => s.lines.some(l => l.trim().length > 0)),
  };
}

function serializeMemoryDocument(doc: ParsedMemoryDocument): string {
  const nonEmptySections = doc.sections.filter(s => s.lines.some(l => l.trim().length > 0));
  if (nonEmptySections.length === 0) {
    return '';
  }

  const out: string[] = [...doc.headerLines];
  for (const section of nonEmptySections) {
    out.push('');
    out.push(`## ${section.title}`);
    for (const line of section.lines) {
      if (line.trim().length === 0) continue;
      out.push(line);
    }
  }

  return `${out.join('\n')}\n`;
}

function countBulletEntries(text: string): number {
  if (!text) return 0;
  let count = 0;
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    if (isBulletLine(line)) {
      count += 1;
    }
  }
  return count;
}

function findOrCreateSection(doc: ParsedMemoryDocument, title: string): MemorySection {
  const targetKey = title.trim().toLowerCase();
  const existing = doc.sections.find(s => s.title.trim().toLowerCase() === targetKey);
  if (existing) {
    return existing;
  }
  const created: MemorySection = { title: title.trim() || DEFAULT_SECTION_TITLE, lines: [] };
  doc.sections.push(created);
  return created;
}

function hasNormalizedEntry(doc: ParsedMemoryDocument, normalizedContent: string): boolean {
  for (const section of doc.sections) {
    for (const line of section.lines) {
      if (isBulletLine(line) && normalizeForDedupe(stripBulletPrefix(line)) === normalizedContent) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Stores and mutates the user's global `~/.claudian-plus/MEMORY.md` file.
 *
 * Uses stat-based read caching (`mtimeMs` + `size`) so repeated prompt reads
 * skip file reads while picking up external editor edits immediately, and
 * serializes all writes behind a single Promise tail to prevent race losses.
 */
export class GlobalMemoryStore {
  private readonly filePath: string;
  private readonly backupPath: string;
  private writeTail: Promise<void> = Promise.resolve();
  private cachedStat: GlobalMemoryFileStat | null = null;
  private cachedRaw: string | null = null;

  constructor(
    private readonly storage: GlobalMemoryStorageAdapter = createHomeMemoryStorage(),
    options: { filePath?: string; backupPath?: string } = {},
  ) {
    this.filePath = options.filePath ?? DEFAULT_GLOBAL_MEMORY_PATH;
    this.backupPath = options.backupPath ?? DEFAULT_GLOBAL_MEMORY_BACKUP_PATH;
  }

  getFilePath(): string {
    return this.filePath;
  }

  getDisplayPath(): string {
    return `~/${this.filePath}`;
  }

  invalidateCache(): void {
    this.cachedStat = null;
    this.cachedRaw = null;
  }

  async loadRaw(): Promise<string> {
    const stat = await this.storage.stat(this.filePath);
    if (!stat) {
      this.cachedStat = null;
      this.cachedRaw = '';
      return '';
    }

    if (
      this.cachedRaw !== null
      && this.cachedStat
      && this.cachedStat.mtimeMs === stat.mtimeMs
      && this.cachedStat.size === stat.size
    ) {
      return this.cachedRaw;
    }

    try {
      const content = await this.storage.read(this.filePath);
      this.cachedStat = stat;
      this.cachedRaw = content;
      return content;
    } catch {
      this.invalidateCache();
      return '';
    }
  }

  async readForPrompt(options: { maxLines?: number; maxChars?: number } = {}): Promise<GlobalMemorySnapshot> {
    const maxLines = Math.max(1, options.maxLines ?? DEFAULT_GLOBAL_MEMORY_MAX_LINES);
    const maxChars = Math.max(100, options.maxChars ?? DEFAULT_GLOBAL_MEMORY_MAX_CHARS);

    const raw = await this.loadRaw();
    const trimmed = raw.replace(/\r\n/g, '\n').trimEnd();
    if (!trimmed) {
      return {
        content: '',
        totalLines: 0,
        keptLines: 0,
        truncated: false,
        entryCount: 0,
      };
    }

    const lines = trimmed.split('\n');
    const totalLines = lines.length;
    const entryCount = countBulletEntries(trimmed);
    const kept: string[] = [];
    let charCount = 0;
    let truncated = false;

    for (const line of lines) {
      if (kept.length >= maxLines) {
        truncated = true;
        break;
      }
      const nextCost = kept.length === 0 ? line.length : line.length + 1;
      if (charCount + nextCost > maxChars) {
        truncated = true;
        break;
      }
      kept.push(line);
      charCount += nextCost;
    }

    return {
      content: kept.join('\n'),
      totalLines,
      keptLines: kept.length,
      truncated,
      entryCount,
    };
  }

  async applyOperations(ops: readonly MemoryDirectiveOp[]): Promise<GlobalMemoryApplyResult> {
    if (ops.length === 0) {
      const raw = await this.loadRaw();
      return {
        changed: false,
        appliedOps: [],
        previousContent: raw || null,
        newContent: raw,
      };
    }

    return this.enqueueWrite(async () => {
      const exists = await this.storage.exists(this.filePath);
      const previousContent = exists ? await this.storage.read(this.filePath) : null;
      const doc = parseMemoryDocument(previousContent ?? '');
      const appliedOps: MemoryDirectiveOp[] = [];

      for (const op of ops) {
        if (op.action === 'add') {
          const cleanContent = stripBulletPrefix(op.content);
          const norm = normalizeForDedupe(cleanContent);
          if (!norm || hasNormalizedEntry(doc, norm)) continue;
          const section = findOrCreateSection(doc, op.section || DEFAULT_SECTION_TITLE);
          section.lines.push(`- ${cleanContent}`);
          appliedOps.push({ ...op, content: cleanContent });
        } else if (op.action === 'replace') {
          const cleanContent = stripBulletPrefix(op.content);
          const matchNeedle = op.match.trim().toLowerCase();
          if (!cleanContent || !matchNeedle) continue;

          let replaced = false;
          for (const section of doc.sections) {
            for (let idx = 0; idx < section.lines.length; idx += 1) {
              const line = section.lines[idx] ?? '';
              if (!isBulletLine(line)) continue;
              const entryText = stripBulletPrefix(line).toLowerCase();
              if (entryText.includes(matchNeedle)) {
                if (op.section && op.section.trim().toLowerCase() !== section.title.trim().toLowerCase()) {
                  section.lines.splice(idx, 1);
                  const target = findOrCreateSection(doc, op.section);
                  target.lines.push(`- ${cleanContent}`);
                } else {
                  section.lines[idx] = `- ${cleanContent}`;
                }
                replaced = true;
                break;
              }
            }
            if (replaced) break;
          }

          if (!replaced) {
            const norm = normalizeForDedupe(cleanContent);
            if (!hasNormalizedEntry(doc, norm)) {
              const section = findOrCreateSection(doc, op.section || DEFAULT_SECTION_TITLE);
              section.lines.push(`- ${cleanContent}`);
              replaced = true;
            }
          }

          if (replaced) {
            appliedOps.push({ ...op, content: cleanContent });
          }
        } else if (op.action === 'remove') {
          const matchNeedle = op.match.trim().toLowerCase();
          if (!matchNeedle) continue;

          let removedAny = false;
          for (const section of doc.sections) {
            const before = section.lines.length;
            section.lines = section.lines.filter((line) => {
              if (!isBulletLine(line)) return true;
              return !stripBulletPrefix(line).toLowerCase().includes(matchNeedle);
            });
            if (section.lines.length !== before) {
              removedAny = true;
            }
          }

          if (removedAny) {
            appliedOps.push(op);
          }
        }
      }

      const newContent = serializeMemoryDocument(doc);
      if (appliedOps.length === 0 || newContent === (previousContent ?? '')) {
        return {
          changed: false,
          appliedOps: [],
          previousContent,
          newContent: previousContent ?? '',
        };
      }

      if (previousContent !== null) {
        await this.storage.write(this.backupPath, previousContent);
      }

      if (newContent === '') {
        await this.storage.delete(this.filePath);
      } else {
        await this.storage.write(this.filePath, newContent);
      }
      this.invalidateCache();

      return {
        changed: true,
        appliedOps,
        previousContent,
        newContent,
      };
    });
  }

  async restoreContent(previousContent: string | null): Promise<void> {
    await this.enqueueWrite(async () => {
      if (previousContent === null) {
        await this.storage.delete(this.filePath);
      } else {
        await this.storage.write(this.filePath, previousContent);
      }
      this.invalidateCache();
    });
  }

  async saveRaw(content: string): Promise<void> {
    await this.enqueueWrite(async () => {
      if (await this.storage.exists(this.filePath)) {
        const existing = await this.storage.read(this.filePath);
        await this.storage.write(this.backupPath, existing);
      }
      const trimmed = content.trim();
      if (!trimmed) {
        await this.storage.delete(this.filePath);
      } else {
        await this.storage.write(this.filePath, `${content.replace(/\r\n/g, '\n').trimEnd()}\n`);
      }
      this.invalidateCache();
    });
  }

  async clear(): Promise<string | null> {
    return this.enqueueWrite(async () => {
      const exists = await this.storage.exists(this.filePath);
      const previousContent = exists ? await this.storage.read(this.filePath) : null;
      if (previousContent !== null) {
        await this.storage.write(this.backupPath, previousContent);
      }
      await this.storage.delete(this.filePath);
      this.invalidateCache();
      return previousContent;
    });
  }

  private enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
    const next = this.writeTail.catch(() => undefined).then(task);
    this.writeTail = next.then(() => undefined, () => undefined);
    return next;
  }
}
