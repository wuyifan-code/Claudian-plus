export const DEFAULT_CONSTITUTION_FOLDER = 'Agent';
export const DEFAULT_SOUL_MAX_CHARS = 2000;
export const DEFAULT_RULES_MAX_CHARS = 4000;
export const DEFAULT_MEMORY_MAX_CHARS = 6000;
export const DEFAULT_MEMORY_MAX_LINES = 200;

export const SOUL_FILENAME = 'SOUL.md';
export const RULES_FILENAME = 'RULES.md';
export const MEMORY_FILENAME = 'MEMORY.md';

export interface ConstitutionStorageAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, content: string): Promise<void>;
}

export interface ConstitutionSectionSnapshot {
  path: string;
  exists: boolean;
  content: string;
  truncated: boolean;
  rawChars: number;
  keptChars: number;
  estimatedTokens: number;
}

export interface ConstitutionSnapshot {
  folder: string;
  soul: ConstitutionSectionSnapshot;
  rules: ConstitutionSectionSnapshot;
  memory: ConstitutionSectionSnapshot;
  hash: string;
  hasContent: boolean;
  truncated: boolean;
  estimatedTokens: number;
}

export interface ConstitutionReadOptions {
  soulMaxChars?: number;
  rulesMaxChars?: number;
  memoryMaxChars?: number;
  memoryMaxLines?: number;
}

export interface ConstitutionMigrateOptions {
  legacySystemPrompt?: string;
  legacyMemoryContent?: string | null;
  defaultSoulTemplate?: string;
  defaultRulesTemplate?: string;
}

export interface ConstitutionMigrationResult {
  folder: string;
  createdFiles: string[];
}

export const DEFAULT_SOUL_TEMPLATE = `# Soul

You are **Claudian Plus**, an Obsidian-native AI assistant specialized in vault organization, Markdown synthesis, and codebase reasoning.

## Principles
- **Obsidian Native**: Respect YAML frontmatter, \`[[wikilinks]]\`, and clean note structures.
- **Safety First**: Use vault-relative paths; confirm destructive changes before modifying user notes.
- **Clarity**: Give concise, verifiable answers grounded in files actually read.
`;

export const DEFAULT_RULES_TEMPLATE = `# Vault Rules

<!-- Add vault-specific conventions here (folder layout, frontmatter fields, wikilink style, language rules). -->
`;

const CJK_CHAR_RE = /[\u3000-\u303F\u3040-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uAC00-\uD7AF\uFF00-\uFFEF]/gu;

/**
 * Normalizes a vault-relative folder path for the three-file constitution.
 * Falls back to `Agent` when empty or unsafe.
 */
export function normalizeConstitutionFolder(folder?: string): string {
  const raw = (folder ?? '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!raw || raw.includes(':')) {
    return DEFAULT_CONSTITUTION_FOLDER;
  }
  const segments = raw.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some(seg => seg === '.' || seg === '..')) {
    return DEFAULT_CONSTITUTION_FOLDER;
  }
  return segments.join('/');
}

/**
 * Estimates tokens locally using 1 CJK character ≈ 1 token and 4 non-CJK chars ≈ 1 token.
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  const cjkMatches = text.match(CJK_CHAR_RE);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;
  const otherCount = Math.max(0, text.length - cjkCount);
  return cjkCount + Math.ceil(otherCount / 4);
}

/** Deterministic dual-lane 64-bit FNV-1a hex hash safe in browser & Node runtimes. */
export function hashConstitutionContent(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x050c5d1f;
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code ^ (i & 0xff);
    h2 = Math.imul(h2, 0x01000193);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

function truncateSectionText(
  raw: string,
  maxChars: number,
  maxLines?: number,
): { content: string; truncated: boolean } {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return { content: '', truncated: false };
  }

  let working = normalized;
  let truncated = false;

  if (typeof maxLines === 'number' && maxLines > 0) {
    const lines = working.split('\n');
    if (lines.length > maxLines) {
      working = lines.slice(0, maxLines).join('\n').trimEnd();
      truncated = true;
    }
  }

  const safeMaxChars = Math.max(100, maxChars);
  if (working.length > safeMaxChars) {
    working = working.slice(0, safeMaxChars).trimEnd();
    truncated = true;
  }

  return { content: working, truncated };
}

/**
 * Reads and initializes the vault-native three-file constitution (`Agent/SOUL.md`,
 * `Agent/RULES.md`, `Agent/MEMORY.md`). Reading is strictly passive (never creates
 * files); `migrateIfNeeded()` creates missing files non-destructively.
 */
export class ConstitutionStore {
  private readonly folder: string;

  constructor(
    private readonly storage: ConstitutionStorageAdapter,
    folder?: string,
  ) {
    this.folder = normalizeConstitutionFolder(folder);
  }

  getPaths(): { folder: string; soulPath: string; rulesPath: string; memoryPath: string } {
    return {
      folder: this.folder,
      soulPath: `${this.folder}/${SOUL_FILENAME}`,
      rulesPath: `${this.folder}/${RULES_FILENAME}`,
      memoryPath: `${this.folder}/${MEMORY_FILENAME}`,
    };
  }

  private async readSection(
    filePath: string,
    maxChars: number,
    maxLines?: number,
  ): Promise<ConstitutionSectionSnapshot> {
    try {
      const exists = await this.storage.exists(filePath);
      if (!exists) {
        return {
          path: filePath,
          exists: false,
          content: '',
          truncated: false,
          rawChars: 0,
          keptChars: 0,
          estimatedTokens: 0,
        };
      }
      const raw = await this.storage.read(filePath);
      const { content, truncated } = truncateSectionText(raw, maxChars, maxLines);
      return {
        path: filePath,
        exists: true,
        content,
        truncated,
        rawChars: raw.length,
        keptChars: content.length,
        estimatedTokens: estimateTokens(content),
      };
    } catch {
      return {
        path: filePath,
        exists: false,
        content: '',
        truncated: false,
        rawChars: 0,
        keptChars: 0,
        estimatedTokens: 0,
      };
    }
  }

  async readSnapshot(options: ConstitutionReadOptions = {}): Promise<ConstitutionSnapshot> {
    const paths = this.getPaths();
    const [soul, rules, memory] = await Promise.all([
      this.readSection(paths.soulPath, options.soulMaxChars ?? DEFAULT_SOUL_MAX_CHARS),
      this.readSection(paths.rulesPath, options.rulesMaxChars ?? DEFAULT_RULES_MAX_CHARS),
      this.readSection(
        paths.memoryPath,
        options.memoryMaxChars ?? DEFAULT_MEMORY_MAX_CHARS,
        options.memoryMaxLines ?? DEFAULT_MEMORY_MAX_LINES,
      ),
    ]);

    const hash = hashConstitutionContent([soul.content, rules.content, memory.content].join('\n---\n'));
    const hasContent = Boolean(soul.content || rules.content || memory.content);
    const truncated = soul.truncated || rules.truncated || memory.truncated;
    const estimatedTokens = soul.estimatedTokens + rules.estimatedTokens + memory.estimatedTokens;

    return {
      folder: this.folder,
      soul,
      rules,
      memory,
      hash,
      hasContent,
      truncated,
      estimatedTokens,
    };
  }

  async migrateIfNeeded(options: ConstitutionMigrateOptions = {}): Promise<ConstitutionMigrationResult> {
    const paths = this.getPaths();
    const createdFiles: string[] = [];

    if (!(await this.storage.exists(paths.soulPath))) {
      let soulBody = (options.defaultSoulTemplate ?? DEFAULT_SOUL_TEMPLATE).trimEnd();
      const legacyCustom = options.legacySystemPrompt?.trim();
      if (legacyCustom) {
        soulBody += `\n\n## Custom Instructions\n\n${legacyCustom}\n`;
      } else {
        soulBody += '\n';
      }
      await this.storage.write(paths.soulPath, soulBody);
      createdFiles.push(paths.soulPath);
    }

    if (!(await this.storage.exists(paths.rulesPath))) {
      const rulesBody = `${(options.defaultRulesTemplate ?? DEFAULT_RULES_TEMPLATE).trimEnd()}\n`;
      await this.storage.write(paths.rulesPath, rulesBody);
      createdFiles.push(paths.rulesPath);
    }

    const legacyMemory = options.legacyMemoryContent?.trim();
    if (legacyMemory && !(await this.storage.exists(paths.memoryPath))) {
      await this.storage.write(paths.memoryPath, `${legacyMemory}\n`);
      createdFiles.push(paths.memoryPath);
    }

    return {
      folder: this.folder,
      createdFiles,
    };
  }
}
