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

export interface AgentSkillDocument {
  name: string;
  description: string;
  instructions: string;
  frontmatter: Record<string, unknown>;
  directoryPath: string;
  filePath: string;
  revision: string;
  /** 'vault' for skills in the vault root; 'home' for skills in the user home (~/.agents/skills/). */
  scope?: AgentSkillScope;
  source?: AgentSkillSource;
}

export interface ResolvedAgentSkillDocument extends AgentSkillSummary {
  instructions: string;
  frontmatter: Record<string, unknown>;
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
