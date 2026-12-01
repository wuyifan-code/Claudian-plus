import type { VaultFileAdapter } from '../storage/VaultFileAdapter';
import type {
  AgentSkillDocument,
  AgentSkillFilesLike,
  AgentSkillInput,
  AgentSkillListResult,
} from './AgentSkill';
import { serializeAgentSkillMarkdown } from './AgentSkillCodec';
import {
  AGENT_SKILLS_ROOT,
  getAgentSkillFilePath,
  getAgentSkillPackagePath,
  HOME_AGENTS_SKILL_SOURCE,
  parseAgentSkillDocument,
  readAgentSkillPackage,
  scanAgentSkillSources,
  VAULT_AGENTS_SKILL_SOURCE,
} from './agentSkillScanner';
import {
  AgentSkillValidationError,
  validateAgentSkillInput,
  validateAgentSkillName,
} from './validateAgentSkill';

export { AGENT_SKILLS_ROOT } from './agentSkillScanner';

/** Filesystem surface needed to scan the home-level skill root. */
export type HomeSkillFiles = AgentSkillFilesLike;

const REPOSITORY_SOURCES = [VAULT_AGENTS_SKILL_SOURCE, HOME_AGENTS_SKILL_SOURCE] as const;

export class AgentSkillRepositoryError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AgentSkillRepositoryError';
  }
}

export class AgentSkillCollisionError extends AgentSkillRepositoryError {
  constructor(readonly skillName: string, options?: ErrorOptions) {
    super(`A skill package named "${skillName}" already exists`, options);
    this.name = 'AgentSkillCollisionError';
  }
}

export class AgentSkillRevisionConflictError extends AgentSkillRepositoryError {
  constructor(readonly skillName: string) {
    super(`Skill "${skillName}" changed since it was loaded`);
    this.name = 'AgentSkillRevisionConflictError';
  }
}

function packagePath(name: string): string {
  return getAgentSkillPackagePath(AGENT_SKILLS_ROOT, name);
}

function skillFilePath(name: string): string {
  return getAgentSkillFilePath(AGENT_SKILLS_ROOT, name);
}

export class AgentSkillRepository {
  private mutationQueue: Promise<void> = Promise.resolve();

  constructor(
    private readonly files: VaultFileAdapter,
    private readonly homeFiles?: HomeSkillFiles | null,
  ) {}

  async list(): Promise<AgentSkillListResult> {
    const { documents, diagnostics } = await scanAgentSkillSources(
      this.files,
      this.homeFiles ?? null,
      REPOSITORY_SOURCES,
    );
    return {
      skills: documents,
      diagnostics,
    };
  }

  async create(input: AgentSkillInput): Promise<AgentSkillDocument> {
    validateAgentSkillInput(input);
    return this.withMutation(async () => {
      const directory = packagePath(input.name);
      if (await this.files.exists(directory)) {
        throw new AgentSkillCollisionError(input.name);
      }
      await this.files.ensureFolder(directory);

      const filePath = skillFilePath(input.name);
      const content = serializeAgentSkillMarkdown({}, input);
      await this.files.write(filePath, content);
      return parseAgentSkillDocument(VAULT_AGENTS_SKILL_SOURCE, input.name, content);
    });
  }

  async update(
    previousName: string,
    expectedRevision: string,
    input: AgentSkillInput,
  ): Promise<AgentSkillDocument> {
    this.assertValidName(previousName);
    validateAgentSkillInput(input);
    return this.withMutation(async () => {
      const current = await this.readVaultDocument(previousName);
      if (current.revision !== expectedRevision) {
        throw new AgentSkillRevisionConflictError(previousName);
      }
      const content = serializeAgentSkillMarkdown(current.frontmatter, input);
      if (previousName === input.name) {
        await this.files.write(current.filePath, content);
        return parseAgentSkillDocument(VAULT_AGENTS_SKILL_SOURCE, input.name, content);
      }

      const oldDirectory = packagePath(previousName);
      const newDirectory = packagePath(input.name);
      if (await this.files.exists(newDirectory)) {
        throw new AgentSkillCollisionError(input.name);
      }
      await this.files.rename(oldDirectory, newDirectory);

      const newFilePath = skillFilePath(input.name);
      try {
        await this.files.write(newFilePath, content);
      } catch (error) {
        // Best-effort rollback of the rename so the skill is not lost.
        try {
          await this.files.rename(newDirectory, oldDirectory);
        } catch {
          // Surface the original write error; the package remains at its new path.
        }
        throw error;
      }
      return parseAgentSkillDocument(VAULT_AGENTS_SKILL_SOURCE, input.name, content);
    });
  }

  async trash(name: string, expectedRevision: string): Promise<void> {
    this.assertValidName(name);
    await this.withMutation(async () => {
      const current = await this.readVaultDocument(name);
      if (current.revision !== expectedRevision) {
        throw new AgentSkillRevisionConflictError(name);
      }
      await this.files.removeFolderRecursive(packagePath(name));
    });
  }

  private assertValidName(name: string): void {
    const error = validateAgentSkillName(name);
    if (error) throw new AgentSkillValidationError('name', error);
  }

  private async readVaultDocument(name: string): Promise<AgentSkillDocument> {
    this.assertValidName(name);
    const directoryPath = packagePath(name);
    if (!(await this.files.exists(directoryPath))) {
      throw new AgentSkillRepositoryError(`Skill package "${name}" does not exist`);
    }
    const { skill } = await readAgentSkillPackage(this.files, VAULT_AGENTS_SKILL_SOURCE, name);
    return skill;
  }

  private withMutation<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.mutationQueue.then(operation, operation);
    this.mutationQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }
}
