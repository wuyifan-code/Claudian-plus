import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  inheritsDesktopProviderEntry,
  readDesktopProviderOverlay,
  selectDesktopProviderOverlay,
} from '@/providers/dsh/runtime/DshProfileInheritance';

const DESKTOP_PATCH = `# Desktop patch layer
- id: ui-settings-general
  name: "@deepseek-ai/dsh-client-ui-settings-general"
  config:
    welcomeNoticeVersion: 2026-08-13.1
- id: llm-pi-ai
  name: "@deepseek-ai/dsh-llm-pi-ai"
  config:
    providers:
      opencode-go:
        models:
          - id: deepseek-v4.1-flash
            name: DeepSeek V4.1 Flash
        apiKeyEnv: OPENCODE_GO_API_KEY
- id: agent-default-model # magpie
  config:
    provider: opencode-go
    model: deepseek-v4.1-flash
    reasoningEffort: high
- id: subagent-model-selection-settings
  name: "@deepseek-ai/dsh-tool-subagent/model-selection-settings"
  config:
    enabled: true
    allowedModels:
      - provider: opencode-go
        model: deepseek-v4.1-flash
- id: meow-memory
  name: meow-memory
  config:
    homeDir: D:\\Qoder\\DeepSeek\\meow-memory
- insert:
    - id: mcp-kimi-cu
      name: "@deepseek-ai/dsh-mcp-client"
`;

describe('Desktop provider routing inheritance', () => {
  let home: string;
  beforeEach(async () => { home = await mkdtemp(join(tmpdir(), 'dsh-profile-test-')); });
  afterEach(async () => { await rm(home, { recursive: true, force: true }); });

  it('keeps provider adapters and routing entries only', () => {
    const overlay = selectDesktopProviderOverlay(DESKTOP_PATCH);
    expect(overlay).toContain('- id: llm-pi-ai');
    expect(overlay).toContain('- id: agent-default-model');
    expect(overlay).toContain('- id: subagent-model-selection-settings');
    expect(overlay).not.toContain('ui-settings-general');
    expect(overlay).not.toContain('meow-memory');
    expect(overlay).not.toContain('mcp-kimi-cu');
    expect(overlay).toContain('          - id: deepseek-v4.1-flash');
    expect(overlay).toContain('reasoningEffort: high');
  });

  it('classifies entry ids', () => {
    expect(inheritsDesktopProviderEntry('llm-pi-ai')).toBe(true);
    expect(inheritsDesktopProviderEntry('agent-default-model')).toBe(true);
    expect(inheritsDesktopProviderEntry('ui-theme')).toBe(false);
  });

  it('returns null when the Desktop profile has no patch layer', async () => {
    expect(await readDesktopProviderOverlay(home)).toBeNull();
    await mkdir(join(home, 'profiles', 'desktop'), { recursive: true });
    await writeFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), '- id: ui-theme\n  config:\n    preference: light\n');
    expect(await readDesktopProviderOverlay(home)).toBeNull();
    await writeFile(join(home, 'profiles', 'desktop', 'cordis.patch.yml'), '- id: llm-deepseek\n  config:\n    models: []\n');
    expect(await readDesktopProviderOverlay(home)).toBe('- id: llm-deepseek\n  config:\n    models: []\n');
  });
});
