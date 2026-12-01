import { createHash } from 'node:crypto';

import type { HomeFileAdapter } from '../storage/HomeFileAdapter';
import type { VaultFileAdapter } from '../storage/VaultFileAdapter';
import type {
  AgentSkillFilesLike,
  AgentSkillSource,
  AgentSkillSourceKind,
  AgentSkillSummary,
  ResolvedAgentSkillDiagnostic,
  ResolvedAgentSkillDocument,
} from './AgentSkill';
import {
  AGENT_SKILL_SOURCES,
  findAgentSkillDocument,
  scanAgentSkillSources,
} from './agentSkillScanner';

export { AGENT_SKILL_SOURCES } from './agentSkillScanner';
export type {
  ResolvedAgentSkillDiagnostic as AgentSkillRegistryDiagnostic,
  ResolvedAgentSkillDocument as AgentSkillRegistryDocument,
  AgentSkillFilesLike as AgentSkillRepositoryLike,
  AgentSkillSource,
  AgentSkillSourceKind,
  AgentSkillSummary,
};

export interface AgentSkillSnapshot {
  revision: string;
  generatedAt: number;
  skills: AgentSkillSummary[];
  diagnostics: ResolvedAgentSkillDiagnostic[];
}

interface RegistryCache {
  revision: string;
  snapshot: AgentSkillSnapshot;
}

function buildRevision(
  summaries: AgentSkillSummary[],
  diagnostics: ResolvedAgentSkillDiagnostic[],
): string {
  const hash = createHash('sha256');
  hash.update('v1');
  for (const summary of summaries) {
    hash.update(
      `|${summary.name}|${summary.source.kind}|${summary.source.rootPath}|${summary.directoryPath}|${summary.revision}`,
    );
  }
  hash.update(`|d${diagnostics.length}`);
  for (const diagnostic of diagnostics) {
    hash.update(`|${diagnostic.source.kind}|${diagnostic.directoryPath}|${diagnostic.message}`);
  }
  return hash.digest('hex');
}

function toSummary(document: ResolvedAgentSkillDocument): AgentSkillSummary {
  return {
    name: document.name,
    description: document.description,
    source: document.source,
    scope: document.scope,
    directoryPath: document.directoryPath,
    filePath: document.filePath,
    revision: document.revision,
  };
}

/**
 * Read-only registry that scans provider skill roots (vault + home) and
 * produces a stable `AgentSkillSnapshot`. The snapshot is cached until
 * `invalidate()` is called. Heavy content (instructions, frontmatter) is
 * loaded on demand via `load()` to keep dropdowns cheap.
 */
export class AgentSkillRegistry {
  private cache: RegistryCache | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(
    private readonly files: AgentSkillFilesLike,
    private readonly homeFiles: AgentSkillFilesLike | null,
  ) {}

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  invalidate(): void {
    this.cache = null;
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Listener errors must not block invalidation.
      }
    }
  }

  async snapshot(): Promise<AgentSkillSnapshot> {
    const cached = this.cache;
    if (cached) {
      return cached.snapshot;
    }

    const { documents, diagnostics } = await scanAgentSkillSources(
      this.files,
      this.homeFiles,
      AGENT_SKILL_SOURCES,
    );
    const skills = documents.map(toSummary);
    const revision = buildRevision(skills, diagnostics);
    const snapshot: AgentSkillSnapshot = {
      revision,
      generatedAt: Date.now(),
      skills,
      diagnostics,
    };
    this.cache = { revision, snapshot };
    return snapshot;
  }

  async load(name: string): Promise<ResolvedAgentSkillDocument | null> {
    return findAgentSkillDocument(this.files, this.homeFiles, AGENT_SKILL_SOURCES, name);
  }
}

export function createAgentSkillRegistry(
  files: VaultFileAdapter,
  homeFiles?: HomeFileAdapter | VaultFileAdapter | null,
): AgentSkillRegistry {
  return new AgentSkillRegistry(files, homeFiles ?? null);
}
