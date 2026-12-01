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
});
