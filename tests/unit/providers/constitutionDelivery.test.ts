import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import { buildSystemPrompt } from '@/core/prompt/mainAgent';
import type { ChatTurnRequest } from '@/core/runtime/types';
import { buildAntigravityPrompt } from '@/providers/antigravity/runtime/buildAntigravityPrompt';
import { ANTIGRAVITY_PROVIDER_CAPABILITIES } from '@/providers/antigravity/types';
import { CLAUDE_PROVIDER_CAPABILITIES } from '@/providers/claude/capabilities';
import { QueryOptionsBuilder } from '@/providers/claude/runtime/ClaudeQueryOptionsBuilder';
import { CODEX_PROVIDER_CAPABILITIES } from '@/providers/codex/capabilities';
import { dshProviderCapabilities } from '@/providers/dsh/capabilities';
import { prepareDshLaunch } from '@/providers/dsh/runtime/DshLaunch';
import { KIMI_PROVIDER_CAPABILITIES } from '@/providers/kimi/capabilities';
import { buildKimiPromptBlocks } from '@/providers/kimi/runtime/buildKimiPrompt';
import { OPENCODE_PROVIDER_CAPABILITIES } from '@/providers/opencode/capabilities';
import { prepareOpencodeLaunchArtifacts } from '@/providers/opencode/runtime/OpencodeLaunchArtifacts';
import { PI_PROVIDER_CAPABILITIES } from '@/providers/pi/capabilities';
import { buildPiPromptText } from '@/providers/pi/runtime/buildPiPrompt';

const SAMPLE_CONSTITUTION = '<agent_constitution folder="Agent" hash="deadbeef">\n<soul>\nTest Soul Directive\n</soul>\n</agent_constitution>';

function makeTurnRequest(): ChatTurnRequest {
  return {
    text: 'Summarize my notes',
    rawText: 'Summarize my notes',
  } as unknown as ChatTurnRequest;
}

describe('7-provider constitution delivery', () => {
  it('declares explicit constitutionDelivery on all 7 providers', () => {
    expect(CLAUDE_PROVIDER_CAPABILITIES.constitutionDelivery).toBe('system-prompt');
    expect(CODEX_PROVIDER_CAPABILITIES.constitutionDelivery).toBe('system-prompt');
    expect(OPENCODE_PROVIDER_CAPABILITIES.constitutionDelivery).toBe('system-prompt');
    expect(PI_PROVIDER_CAPABILITIES.constitutionDelivery).toBe('system-prompt');
    expect(KIMI_PROVIDER_CAPABILITIES.constitutionDelivery).toBe('first-turn');
    expect(ANTIGRAVITY_PROVIDER_CAPABILITIES.constitutionDelivery).toBe('first-turn');
    expect(dshProviderCapabilities.constitutionDelivery).toBe('persona-config');
  });

  it('delivers constitution block in system-prompt channel for Claude, Codex, OpenCode, and Pi', async () => {
    const claudeCfg = QueryOptionsBuilder.buildPersistentQueryConfig({
      vaultPath: '/vault',
      cliPath: '/bin/claude',
      settings: { model: 'claude-sonnet-4-5', permissionMode: 'normal', effortLevel: 'high' } as any,
      customEnv: {},
      enhancedPath: '',
      mcpManager: { getAllDisallowedMcpTools: () => [] } as any,
      pluginManager: { getPluginsKey: () => '' } as any,
      constitutionBlock: SAMPLE_CONSTITUTION,
    });
    const baseCfgKey = QueryOptionsBuilder.buildPersistentQueryConfig({
      vaultPath: '/vault',
      cliPath: '/bin/claude',
      settings: { model: 'claude-sonnet-4-5', permissionMode: 'normal', effortLevel: 'high' } as any,
      customEnv: {},
      enhancedPath: '',
      mcpManager: { getAllDisallowedMcpTools: () => [] } as any,
      pluginManager: { getPluginsKey: () => '' } as any,
    });
    expect(claudeCfg.systemPromptKey).not.toBe(baseCfgKey.systemPromptKey);

    const codexPrompt = buildSystemPrompt({ vaultPath: '/vault', constitutionBlock: SAMPLE_CONSTITUTION });
    expect(codexPrompt).toContain('Test Soul Directive');

    const opencodeRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'claudian-plus-oc-const-'));
    try {
      const opencodeArtifacts = await prepareOpencodeLaunchArtifacts({
        runtimeEnv: {},
        workspaceRoot: opencodeRoot,
        settings: { vaultPath: '/vault', constitutionBlock: SAMPLE_CONSTITUTION },
      });
      const opencodePrompt = await fs.readFile(opencodeArtifacts.systemPromptPath, 'utf8');
      expect(opencodePrompt).toContain('Test Soul Directive');
    } finally {
      await fs.rm(opencodeRoot, { recursive: true, force: true });
    }

    const piSystemPrompt = buildSystemPrompt({ vaultPath: '/vault', constitutionBlock: SAMPLE_CONSTITUTION });
    expect(piSystemPrompt).toContain('Test Soul Directive');
    expect(buildPiPromptText(makeTurnRequest(), [], [])).not.toContain('Test Soul Directive');
  });

  it('delivers constitution block in first-turn appendices for Kimi and Antigravity', () => {
    const kimiBlocks = buildKimiPromptBlocks(makeTurnRequest(), [], [SAMPLE_CONSTITUTION]);
    const kimiText = kimiBlocks.map(b => (b.type === 'text' ? b.text : '')).join('\n');
    expect(kimiText).toContain('Test Soul Directive');

    const agyPrompt = buildAntigravityPrompt(makeTurnRequest(), [], [SAMPLE_CONSTITUTION]);
    expect(agyPrompt).toContain('Test Soul Directive');
  });

  it('delivers constitution block in DSH persona-config launch overlay', async () => {
    const parent = await fs.mkdtemp(path.join(os.tmpdir(), 'claudian-plus-dsh-const-'));
    const artifacts = await prepareDshLaunch(path.join(parent, 'cmdline.mjs'), {
      parent,
      constitutionBlock: SAMPLE_CONSTITUTION,
    });
    try {
      const overlayRaw = await fs.readFile(artifacts.patchPaths[0], 'utf8');
      expect(overlayRaw).toContain('Test Soul Directive');
      expect(overlayRaw).toContain('@deepseek-ai/dsh-persona');
    } finally {
      await artifacts.dispose();
      await fs.rm(parent, { recursive: true, force: true });
    }
  });
});
