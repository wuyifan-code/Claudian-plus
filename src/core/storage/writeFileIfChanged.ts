import * as fsp from 'node:fs/promises';
import * as path from 'node:path';

/**
 * Writes UTF-8 `content` to `filePath` only when the file does not yet exist
 * or its contents differ, avoiding unnecessary disk writes and mtime churn.
 */
export async function writeFileIfChanged(filePath: string, content: string): Promise<void> {
  try {
    if (await fsp.readFile(filePath, 'utf8') === content) {
      return;
    }
  } catch {
    // Missing or unreadable file; recreate below.
  }

  await fsp.mkdir(path.dirname(filePath), { recursive: true });
  await fsp.writeFile(filePath, content, 'utf8');
}
