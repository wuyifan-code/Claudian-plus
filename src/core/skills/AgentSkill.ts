export type AgentSkillScope = 'vault' | 'home';

export type AgentSkillSourceKind =
  | 'vault-opencode'
  | 'vault-claude'
  | 'vault-codex'
  | 'vault-agents'
  | 'home-opencode'
  | 'home-claude'
  | 'home-codex'
  | 'home-agents';

export interface AgentSkillSource {
  kind: AgentSkillSourceKind;
  rootPath: string;
  scope: AgentSkillScope;
  /** Vault roots require folder === name; home roots accept versioned folders. */
  strictDirectoryName: boolean;
}

export interface AgentSkillSummary {
  name: string;
  description: string;
  source: AgentSkillSource;
  scope: AgentSkillScope;
  directoryPath: string;
  filePath: string;
  revision: string;
}

export interface AgentSkillDocument extends Omit<AgentSkillSummary, 'scope' | 'source'> {
  instructions: string;
  frontmatter: Record<string, unknown>;
  /** 'vault' for skills in a vault root; 'home' for skills in a user home root. */
  scope?: AgentSkillScope;
  source?: AgentSkillSource;
}

export interface ResolvedAgentSkillDocument extends AgentSkillDocument {
  scope: AgentSkillScope;
  source: AgentSkillSource;
}

export interface AgentSkillInput {
  name: string;
  description: string;
  instructions: string;
}

export interface AgentSkillDiagnostic {
  directoryPath: string;
  message: string;
  source?: AgentSkillSource;
}

export interface ResolvedAgentSkillDiagnostic extends AgentSkillDiagnostic {
  source: AgentSkillSource;
}

export interface AgentSkillListResult {
  skills: AgentSkillDocument[];
  diagnostics: AgentSkillDiagnostic[];
}

export interface AgentSkillMutationResult<T> {
  value: T;
  refreshFailed: boolean;
}

/** Minimal read-only filesystem surface needed to scan a skill root. */
export interface AgentSkillFilesLike {
  exists(path: string): Promise<boolean>;
  listFolders(folder: string): Promise<string[]>;
  read(path: string): Promise<string>;
}
