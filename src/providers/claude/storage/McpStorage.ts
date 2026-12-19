import { Notice } from 'obsidian';

import { NotifiedMutationError } from '../../../core/storage/NotifiedMutationError';
import type { VaultFileAdapter } from '../../../core/storage/VaultFileAdapter';
import type {
  ManagedMcpConfigFile,
  ManagedMcpServer,
  McpServerConfig,
} from '../../../core/types';
import { DEFAULT_MCP_SERVER, isValidMcpServerConfig } from '../../../core/types';
import { isRecord } from '../../../utils/guards';

export const MCP_CONFIG_PATH = '.claude/mcp.json';
const INVALID_MCP_CONFIG_MESSAGE =
  'Failed to update .claude/mcp.json because it contains invalid JSON.';

const LEGACY_LOOPBACK_SSE_URL = /^http:\/\/127\.0\.0\.1:\d+\/sse$/;

function isLegacyLoopbackObsidianEntry(entry: unknown): boolean {
  if (!isRecord(entry)) {
    return false;
  }
  const keys = Object.keys(entry);
  if (keys.length === 0 || keys.length > 2) {
    return false;
  }
  for (const key of keys) {
    if (key !== 'url' && key !== 'type') {
      return false;
    }
  }
  if ('type' in entry && entry.type !== 'sse') {
    return false;
  }
  return typeof entry.url === 'string' && LEGACY_LOOPBACK_SSE_URL.test(entry.url);
}

/**
 * Removes the legacy loopback SSE `obsidian` entry left by retired
 * `ObsidianMcpServer` versions while preserving all other servers, user-defined
 * `obsidian` configs, and malformed files.
 */
export async function cleanupLegacyLoopbackObsidianMcp(
  adapter: VaultFileAdapter,
): Promise<boolean> {
  if (!(await adapter.exists(MCP_CONFIG_PATH))) {
    return false;
  }

  let parsed: unknown;
  try {
    const raw = await adapter.read(MCP_CONFIG_PATH);
    parsed = JSON.parse(raw);
  } catch {
    return false;
  }

  if (!isRecord(parsed) || !isRecord(parsed.mcpServers)) {
    return false;
  }

  if (!isLegacyLoopbackObsidianEntry(parsed.mcpServers.obsidian)) {
    return false;
  }

  delete parsed.mcpServers.obsidian;
  await adapter.write(MCP_CONFIG_PATH, JSON.stringify(parsed, null, 2));
  return true;
}

export class McpStorage {
  constructor(private adapter: VaultFileAdapter) {}

  async load(): Promise<ManagedMcpServer[]> {
    try {
      if (!(await this.adapter.exists(MCP_CONFIG_PATH))) {
        return [];
      }

      const content = await this.adapter.read(MCP_CONFIG_PATH);
      const file = JSON.parse(content) as ManagedMcpConfigFile;

      if (!file.mcpServers || typeof file.mcpServers !== 'object') {
        return [];
      }

      const claudianMeta = file._claudian?.servers ?? {};
      const servers: ManagedMcpServer[] = [];

      for (const [name, config] of Object.entries(file.mcpServers)) {
        if (!isValidMcpServerConfig(config)) {
          continue;
        }

        const meta = claudianMeta[name] ?? {};
        const disabledTools = Array.isArray(meta.disabledTools)
          ? meta.disabledTools.filter((tool) => typeof tool === 'string')
          : undefined;
        const normalizedDisabledTools =
          disabledTools && disabledTools.length > 0 ? disabledTools : undefined;

        servers.push({
          name,
          config,
          enabled: meta.enabled ?? DEFAULT_MCP_SERVER.enabled,
          contextSaving: meta.contextSaving ?? DEFAULT_MCP_SERVER.contextSaving,
          disabledTools: normalizedDisabledTools,
          description: meta.description,
        });
      }

      return servers;
    } catch {
      return [];
    }
  }

  async save(servers: ManagedMcpServer[]): Promise<void> {
    const mcpServers: Record<string, McpServerConfig> = {};
    const claudianServers: Record<
      string,
      { enabled?: boolean; contextSaving?: boolean; disabledTools?: string[]; description?: string }
    > = {};

    for (const server of servers) {
      mcpServers[server.name] = server.config;

      // Only store Claudian Plus metadata if different from defaults
      const meta: {
        enabled?: boolean;
        contextSaving?: boolean;
        disabledTools?: string[];
        description?: string;
      } = {};

      if (server.enabled !== DEFAULT_MCP_SERVER.enabled) {
        meta.enabled = server.enabled;
      }
      if (server.contextSaving !== DEFAULT_MCP_SERVER.contextSaving) {
        meta.contextSaving = server.contextSaving;
      }
      const normalizedDisabledTools = server.disabledTools
        ?.map((tool) => tool.trim())
        .filter((tool) => tool.length > 0);
      if (normalizedDisabledTools && normalizedDisabledTools.length > 0) {
        meta.disabledTools = normalizedDisabledTools;
      }
      if (server.description) {
        meta.description = server.description;
      }

      if (Object.keys(meta).length > 0) {
        claudianServers[server.name] = meta;
      }
    }

    let existing: Record<string, unknown> | null = null;
    if (await this.adapter.exists(MCP_CONFIG_PATH)) {
      const raw = await this.adapter.read(MCP_CONFIG_PATH);
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          existing = parsed as Record<string, unknown>;
        }
      } catch {
        new Notice(INVALID_MCP_CONFIG_MESSAGE);
        throw new NotifiedMutationError(INVALID_MCP_CONFIG_MESSAGE);
      }
    }

    const file: Record<string, unknown> = existing ? { ...existing } : {};
    file.mcpServers = mcpServers;

    const existingClaudianPlus =
      existing && typeof existing._claudian === 'object'
        ? (existing._claudian as Record<string, unknown>)
        : null;

    if (Object.keys(claudianServers).length > 0) {
      file._claudian = { ...(existingClaudianPlus ?? {}), servers: claudianServers };
    } else if (existingClaudianPlus) {
      const rest = { ...existingClaudianPlus };
      delete rest.servers;
      if (Object.keys(rest).length > 0) {
        file._claudian = rest;
      } else {
        delete file._claudian;
      }
    } else {
      delete file._claudian;
    }

    const content = JSON.stringify(file, null, 2);
    await this.adapter.write(MCP_CONFIG_PATH, content);
  }

  async exists(): Promise<boolean> {
    return this.adapter.exists(MCP_CONFIG_PATH);
  }
}
