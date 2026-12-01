import type { AgentSkillFilesLike } from '@/core/skills/AgentSkill';
import {
  AGENT_SKILL_SOURCES,
  findAgentSkillDocument,
  hashAgentSkillContent,
  HOME_AGENTS_SKILL_SOURCE,
  scanAgentSkillSources,
  VAULT_AGENTS_SKILL_SOURCE,
} from '@/core/skills/agentSkillScanner';

function createMemoryFiles(files: Record<string, string> = {}): AgentSkillFilesLike {
  const store = { ...files };
  const folders = new Set<string>();
  for (const filePath of Object.keys(store)) {
    const parts = filePath.split('/');
    for (let i = 1; i < parts.length; i += 1) {
      folders.add(parts.slice(0, i).join('/'));
    }
  }
  return {
    exists: async (target: string) => target in store || folders.has(target),
    read: async (target: string) => {
      if (!(target in store)) throw new Error(`File not found: ${target}`);
      return store[target];
    },
    listFolders: async (folder: string) => (
      [...folders].filter(entry => (
        entry.startsWith(`${folder}/`) && entry.slice(folder.length + 1).indexOf('/') === -1
      ))
    ),
  };
}

function skillMarkdown(name: string, description: string, body = 'Run carefully.'): string {
  return `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;
}

describe('agentSkillScanner', () => {
  it('scans vault and home sources with first-source deduplication and deterministic sorting', async () => {
    const vault = createMemoryFiles({
      '.agents/skills/shared/SKILL.md': skillMarkdown('shared', 'Vault version'),
      '.claude/skills/alpha/SKILL.md': skillMarkdown('alpha', 'Claude skill'),
      '.agents/skills/bad/SKILL.md': 'missing frontmatter',
    });
    const home = createMemoryFiles({
      '.agents/skills/shared-1.0.0/SKILL.md': skillMarkdown('shared', 'Home duplicate'),
      '.agents/skills/zeta-2.0.0/SKILL.md': skillMarkdown('zeta', 'Home only'),
    });

    const result = await scanAgentSkillSources(vault, home, AGENT_SKILL_SOURCES);

    expect(result.documents.map(doc => `${doc.name}:${doc.source.kind}`)).toEqual([
      'alpha:vault-claude',
      'shared:vault-agents',
      'zeta:home-agents',
    ]);
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]).toMatchObject({
      directoryPath: '.agents/skills/bad',
      source: VAULT_AGENTS_SKILL_SOURCE,
    });
  });

  it('loads a single skill document by name respecting source priority', async () => {
    const vault = createMemoryFiles({
      '.agents/skills/shared/SKILL.md': skillMarkdown('shared', 'Vault', 'Vault body'),
    });
    const home = createMemoryFiles({
      '.agents/skills/shared-1.0.0/SKILL.md': skillMarkdown('shared', 'Home', 'Home body'),
      '.agents/skills/home-only-1.0.0/SKILL.md': skillMarkdown('home-only', 'Home', 'Home only body'),
    });

    const vaultHit = await findAgentSkillDocument(
      vault,
      home,
      [VAULT_AGENTS_SKILL_SOURCE, HOME_AGENTS_SKILL_SOURCE],
      'shared',
    );
    expect(vaultHit?.instructions).toBe('Vault body');
    expect(vaultHit?.revision).toBe(hashAgentSkillContent(skillMarkdown('shared', 'Vault', 'Vault body')));

    const homeHit = await findAgentSkillDocument(
      vault,
      home,
      [VAULT_AGENTS_SKILL_SOURCE, HOME_AGENTS_SKILL_SOURCE],
      'home-only',
    );
    expect(homeHit?.instructions).toBe('Home only body');
    expect(homeHit?.scope).toBe('home');
  });

  it('records a diagnostic for unreadable roots without aborting remaining sources', async () => {
    const vault = createMemoryFiles({
      '.agents/skills/good/SKILL.md': skillMarkdown('good', 'Healthy vault skill'),
    });
    const faultyVault: AgentSkillFilesLike = {
      ...vault,
      exists: async (target: string) => target === '.opencode/skills' || vault.exists(target),
      listFolders: async (folder: string) => {
        if (folder === '.opencode/skills') {
          throw new Error('EACCES: permission denied');
        }
        return vault.listFolders(folder);
      },
    };

    const result = await scanAgentSkillSources(faultyVault, null, AGENT_SKILL_SOURCES);
    expect(result.documents.map(doc => doc.name)).toEqual(['good']);
    expect(result.diagnostics).toContainEqual({
      source: AGENT_SKILL_SOURCES[0],
      directoryPath: '.opencode/skills',
      message: 'EACCES: permission denied',
    });
  });

  it('reports invalid directory names before missing SKILL.md on strict roots and uses direct lookup in findAgentSkillDocument', async () => {
    const listFoldersMock = jest.fn(async (folder: string) => (
      folder === '.agents/skills' ? ['.agents/skills/Bad Name', '.agents/skills/valid-skill'] : []
    ));
    const vault: AgentSkillFilesLike = {
      exists: async (target: string) => (
        target === '.agents/skills'
        || target === '.agents/skills/valid-skill/SKILL.md'
      ),
      read: async (target: string) => {
        if (target === '.agents/skills/valid-skill/SKILL.md') {
          return skillMarkdown('valid-skill', 'Valid', 'Direct hit');
        }
        throw new Error(`Missing: ${target}`);
      },
      listFolders: listFoldersMock,
    };

    const scanned = await scanAgentSkillSources(vault, null, [VAULT_AGENTS_SKILL_SOURCE]);
    expect(scanned.documents.map(doc => doc.name)).toEqual(['valid-skill']);
    expect(scanned.diagnostics).toHaveLength(1);
    expect(scanned.diagnostics[0].directoryPath).toBe('.agents/skills/Bad Name');
    expect(scanned.diagnostics[0].message).not.toContain('missing SKILL.md');

    listFoldersMock.mockClear();
    const loaded = await findAgentSkillDocument(vault, null, [VAULT_AGENTS_SKILL_SOURCE], 'valid-skill');
    expect(loaded?.instructions).toBe('Direct hit');
    expect(listFoldersMock).not.toHaveBeenCalled();
  });
});
