import { createHash } from 'node:crypto';
import * as path from 'node:path';

import type {
  AgentSkillFilesLike,
  AgentSkillSource,
  ResolvedAgentSkillDiagnostic,
  ResolvedAgentSkillDocument,
} from './AgentSkill';
import { AgentSkillCodecError, parseAgentSkillMarkdown } from './AgentSkillCodec';
import { validateAgentSkillName } from './validateAgentSkill';

export const AGENT_SKILLS_ROOT = '.agents/skills';
export const AGENT_SKILL_FILENAME = 'SKILL.md';

export const VAULT_AGENTS_SKILL_SOURCE: AgentSkillSource = {
  kind: 'vault-agents',
  rootPath: AGENT_SKILLS_ROOT,
  scope: 'vault',
  strictDirectoryName: true,
};

export const HOME_AGENTS_SKILL_SOURCE: AgentSkillSource = {
  kind: 'home-agents',
  rootPath: AGENT_SKILLS_ROOT,
  scope: 'home',
  strictDirectoryName: false,
};

export const AGENT_SKILL_SOURCES: readonly AgentSkillSource[] = [
  { kind: 'vault-opencode', rootPath: '.opencode/skills', scope: 'vault', strictDirectoryName: true },
  { kind: 'vault-claude', rootPath: '.claude/skills', scope: 'vault', strictDirectoryName: true },
  { kind: 'vault-codex', rootPath: '.codex/skills', scope: 'vault', strictDirectoryName: true },
  VAULT_AGENTS_SKILL_SOURCE,
  { kind: 'home-opencode', rootPath: '.config/opencode/skills', scope: 'home', strictDirectoryName: false },
  { kind: 'home-claude', rootPath: '.claude/skills', scope: 'home', strictDirectoryName: false },
  { kind: 'home-codex', rootPath: '.codex/skills', scope: 'home', strictDirectoryName: false },
  HOME_AGENTS_SKILL_SOURCE,
];

function normalizePosixPath(value: string): string {
  return value.replace(/\\/g, '/');
}

export function hashAgentSkillContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function getAgentSkillPackagePath(rootPath: string, folderName: string): string {
  return `${rootPath}/${folderName}`;
}

export function getAgentSkillFilePath(rootPath: string, folderName: string): string {
  return `${getAgentSkillPackagePath(rootPath, folderName)}/${AGENT_SKILL_FILENAME}`;
}

export function parseAgentSkillDocument(
  source: AgentSkillSource,
  folderName: string,
  raw: string,
): ResolvedAgentSkillDocument {
  let parsed;
  try {
    parsed = parseAgentSkillMarkdown(raw, folderName, {
      strictDirectoryName: source.strictDirectoryName,
    });
  } catch (error) {
    if (error instanceof AgentSkillCodecError) {
      throw error;
    }
    throw new AgentSkillCodecError(`Could not parse ${AGENT_SKILL_FILENAME}`, { cause: error });
  }

  return {
    ...parsed,
    source,
    scope: source.scope,
    directoryPath: getAgentSkillPackagePath(source.rootPath, folderName),
    filePath: getAgentSkillFilePath(source.rootPath, folderName),
    revision: hashAgentSkillContent(raw),
  };
}

export async function readAgentSkillPackage(
  files: AgentSkillFilesLike,
  source: AgentSkillSource,
  folderName: string,
): Promise<ResolvedAgentSkillDocument> {
  if (source.strictDirectoryName) {
    const nameError = validateAgentSkillName(folderName);
    if (nameError) {
      throw new AgentSkillCodecError(nameError);
    }
  }
  const filePath = getAgentSkillFilePath(source.rootPath, folderName);
  if (!(await files.exists(filePath))) {
    throw new AgentSkillCodecError(`Skill package "${folderName}" is missing ${AGENT_SKILL_FILENAME}`);
  }
  const raw = await files.read(filePath);
  return parseAgentSkillDocument(source, folderName, raw);
}

async function listDirectSkillFolders(
  files: AgentSkillFilesLike | null,
  rootPath: string,
): Promise<string[]> {
  if (!files || !(await files.exists(rootPath))) {
    return [];
  }
  const normalizedRoot = normalizePosixPath(rootPath);
  const listing = await files.listFolders(rootPath);
  return listing
    .map(normalizePosixPath)
    .filter(folder => path.posix.dirname(folder) === normalizedRoot)
    .sort((left, right) => left.localeCompare(right));
}

export async function scanAgentSkillSources(
  vaultFiles: AgentSkillFilesLike,
  homeFiles: AgentSkillFilesLike | null,
  sources: readonly AgentSkillSource[],
): Promise<{
  documents: ResolvedAgentSkillDocument[];
  diagnostics: ResolvedAgentSkillDiagnostic[];
}> {
  const documents: ResolvedAgentSkillDocument[] = [];
  const diagnostics: ResolvedAgentSkillDiagnostic[] = [];
  const seenNames = new Set<string>();

  for (const source of sources) {
    const files = source.scope === 'home' ? homeFiles : vaultFiles;
    if (!files) {
      continue;
    }

    let directPackages: string[];
    try {
      directPackages = await listDirectSkillFolders(files, source.rootPath);
    } catch (error) {
      diagnostics.push({
        source,
        directoryPath: source.rootPath,
        message: error instanceof Error ? error.message : 'Could not scan skill root',
      });
      continue;
    }

    for (const directoryPath of directPackages) {
      const folderName = path.posix.basename(directoryPath);
      try {
        const skill = await readAgentSkillPackage(files, source, folderName);
        if (seenNames.has(skill.name)) {
          continue;
        }
        seenNames.add(skill.name);
        documents.push(skill);
      } catch (error) {
        diagnostics.push({
          source,
          directoryPath,
          message: error instanceof Error ? error.message : 'Could not read skill package',
        });
      }
    }
  }

  documents.sort((left, right) => left.name.localeCompare(right.name));
  diagnostics.sort((left, right) => (
    left.directoryPath.localeCompare(right.directoryPath)
    || left.source.kind.localeCompare(right.source.kind)
    || left.message.localeCompare(right.message)
  ));
  return { documents, diagnostics };
}

export async function findAgentSkillDocument(
  vaultFiles: AgentSkillFilesLike,
  homeFiles: AgentSkillFilesLike | null,
  sources: readonly AgentSkillSource[],
  name: string,
): Promise<ResolvedAgentSkillDocument | null> {
  const isStrictName = validateAgentSkillName(name) === null;

  for (const source of sources) {
    const files = source.scope === 'home' ? homeFiles : vaultFiles;
    if (!files) {
      continue;
    }

    if (source.strictDirectoryName) {
      if (!isStrictName) {
        continue;
      }
      try {
        const skill = await readAgentSkillPackage(files, source, name);
        if (skill.name === name) {
          return skill;
        }
      } catch {
        continue;
      }
      continue;
    }

    let directPackages: string[];
    try {
      directPackages = await listDirectSkillFolders(files, source.rootPath);
    } catch {
      continue;
    }

    for (const directoryPath of directPackages) {
      const folderName = path.posix.basename(directoryPath);
      try {
        const skill = await readAgentSkillPackage(files, source, folderName);
        if (skill.name === name) {
          return skill;
        }
      } catch {
        continue;
      }
    }
  }
  return null;
}
