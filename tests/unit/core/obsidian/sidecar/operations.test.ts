import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { dispatchTool } from '@/core/obsidian/sidecar/operations';

describe('portable sidecar operations', () => {
  let vaultDir: string;

  beforeEach(async () => {
    vaultDir = await fs.mkdtemp(path.join(os.tmpdir(), 'claudian-plus-sidecar-ops-'));
    await fs.writeFile(path.join(vaultDir, 'Note.md'), '---\ntags:\n  - seed\n---\n\nSee [[Target]]\n', 'utf8');
    await fs.writeFile(path.join(vaultDir, 'Target.md'), '# Target\n', 'utf8');
    await fs.mkdir(path.join(vaultDir, 'templates'), { recursive: true });
    await fs.writeFile(path.join(vaultDir, 'templates', 'T.md'), '# Template\n', 'utf8');
  });

  afterEach(async () => {
    await fs.rm(vaultDir, { recursive: true, force: true });
  });

  it('reads and updates Markdown frontmatter while blocking templates writes and path escape', async () => {
    const initial = await dispatchTool(vaultDir, 'properties_get', { path: 'Note.md' }) as {
      frontmatter: Record<string, unknown>;
    };
    expect(initial.frontmatter.tags).toEqual(['seed']);

    await dispatchTool(vaultDir, 'properties_set', {
      path: 'Note.md',
      set: { status: 'ready' },
    }, true);
    const updated = await dispatchTool(vaultDir, 'properties_get', { path: 'Note.md' }) as {
      frontmatter: Record<string, unknown>;
    };
    expect(updated.frontmatter.status).toBe('ready');

    await expect(
      dispatchTool(vaultDir, 'properties_set', { path: 'templates/T.md', set: { status: 'x' } }, true),
    ).rejects.toThrow('templates/');

    await expect(
      dispatchTool(vaultDir, 'properties_get', { path: '../outside.md' }),
    ).rejects.toThrow('relative to the current vault');
  });

  it('computes wiki links and graph neighbors', async () => {
    const links = await dispatchTool(vaultDir, 'links_get', { path: 'Note.md' }) as {
      outgoing: Array<{ target: string }>;
    };
    expect(links.outgoing.map(entry => entry.target)).toEqual(['Target.md']);

    const neighbors = await dispatchTool(vaultDir, 'graph_neighbors', { path: 'Note.md', depth: 1 }) as {
      neighbors: Array<{ path: string; distance: number }>;
    };
    expect(neighbors.neighbors).toEqual([{ path: 'Target.md', distance: 1 }]);
  });
});
