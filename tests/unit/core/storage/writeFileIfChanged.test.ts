import * as fsp from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { writeFileIfChanged } from '@/core/storage/writeFileIfChanged';

describe('writeFileIfChanged', () => {
  it('creates missing parent directories, writes once, and skips rewriting identical content', async () => {
    const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'claudian-write-if-changed-'));
    try {
      const target = path.join(tmpDir, 'nested', 'config.json');
      await writeFileIfChanged(target, '{"ok":true}\n');
      expect(await fsp.readFile(target, 'utf8')).toBe('{"ok":true}\n');

      const fixedTime = new Date('2025-01-01T00:00:00.000Z');
      await fsp.utimes(target, fixedTime, fixedTime);

      await writeFileIfChanged(target, '{"ok":true}\n');
      const afterSame = await fsp.stat(target);
      expect(afterSame.mtimeMs).toBe(fixedTime.getTime());

      await writeFileIfChanged(target, '{"ok":false}\n');
      expect(await fsp.readFile(target, 'utf8')).toBe('{"ok":false}\n');
    } finally {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
