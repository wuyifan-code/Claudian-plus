import {
  formatObsidianToolJson,
  isTemplateVaultPath,
  MAX_OBSIDIAN_WRITE_OPERATIONS,
  parseCanvasWritePlan,
  parsePropertiesOperation,
  requestObsidianWriteApproval,
  requireVaultRelativePath,
} from '@/core/obsidian/obsidianToolKernel';

describe('obsidianToolKernel', () => {
  it('normalizes safe vault-relative paths and rejects traversal or host paths', () => {
    expect(requireVaultRelativePath('./notes//a.md')).toBe('notes/a.md');
    expect(requireVaultRelativePath('folder\\sub\\note.md')).toBe('folder/sub/note.md');

    for (const bad of ['', '   ', '/etc/passwd', 'C:\\Windows\\win.ini', '../escape.md', 'a/../b.md', 'a\0b.md']) {
      expect(() => requireVaultRelativePath(bad)).toThrow();
    }
  });

  it('detects template vault paths case-insensitively', () => {
    expect(isTemplateVaultPath('Templates/daily.md')).toBe(true);
    expect(isTemplateVaultPath('work/templates/note.md')).toBe(true);
    expect(isTemplateVaultPath('notes/template-guide.md')).toBe(false);
  });

  it('validates canvas write plans and enforces the operation budget', () => {
    const valid = parseCanvasWritePlan({
      nodeOps: [{ action: 'add', node: { id: 'n1', text: 'hi' } }],
      edgeOps: [{ action: 'add', edge: { id: 'e1', fromNode: 'n1', toNode: 'n2' } }],
    });
    expect(valid.nodeOps).toHaveLength(1);
    expect(valid.edgeOps).toHaveLength(1);

    expect(() => parseCanvasWritePlan(null)).toThrow('plan must be an object');
    expect(() => parseCanvasWritePlan({ nodeOps: [{ action: 'bad' }] })).toThrow('nodeOps');

    const tooMany = Array.from({ length: MAX_OBSIDIAN_WRITE_OPERATIONS + 1 }, (_, i) => ({
      action: 'add',
      node: { id: `n${i}` },
    }));
    expect(() => parseCanvasWritePlan({ nodeOps: tooMany, edgeOps: [] })).toThrow(
      `limited to ${MAX_OBSIDIAN_WRITE_OPERATIONS}`,
    );
  });

  it('validates properties operations and truncates oversized JSON results', () => {
    expect(parsePropertiesOperation({ set: { status: 'done' }, delete: ['old'] })).toEqual({
      set: { status: 'done' },
      delete: ['old'],
    });
    expect(() => parsePropertiesOperation({})).toThrow('at least one property');
    expect(() => parsePropertiesOperation({ set: 'bad' })).toThrow('set must be an object');
    expect(() => parsePropertiesOperation({ delete: [123] })).toThrow('delete must be an array');

    const truncated = formatObsidianToolJson({ body: 'x'.repeat(200) }, 50);
    expect(truncated).toContain('[result truncated]');
  });

  it('denies writes when no approval callback is present and forwards decision options when present', async () => {
    await expect(requestObsidianWriteApproval(null, 'obsidian.canvas_write', {}, 'diff')).resolves.toBe('deny');
    const approval = jest.fn().mockResolvedValue('allow');
    await expect(
      requestObsidianWriteApproval(approval, 'obsidian.canvas_write', { path: 'a.canvas' }, 'diff'),
    ).resolves.toBe('allow');
    expect(approval).toHaveBeenCalledWith(
      'obsidian.canvas_write',
      { path: 'a.canvas' },
      'diff',
      expect.objectContaining({ decisionOptions: expect.any(Array) }),
    );
  });
});
