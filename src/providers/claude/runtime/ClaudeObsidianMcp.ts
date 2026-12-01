import type { McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk';
import type { App } from 'obsidian';
import type * as ZodModule from 'zod';

import {
  executeObsidianCanvasRead,
  executeObsidianCanvasUndo,
  executeObsidianCanvasWriteInteractive,
  executeObsidianCanvasWritePreview,
  executeObsidianDataviewQuery,
  executeObsidianGraphNeighbors,
  executeObsidianLinksGet,
  executeObsidianPropertiesGet,
  executeObsidianPropertiesSetInteractive,
  executeObsidianVaultSearch,
  formatObsidianToolJson,
} from '../../../core/obsidian';
import type { ApprovalCallback } from '../../../core/runtime/types';

function result(value: unknown) {
  return { content: [{ type: 'text' as const, text: formatObsidianToolJson(value) }] };
}

function errorResult(error: unknown) {
  return {
    content: [{ type: 'text' as const, text: error instanceof Error ? error.message : String(error) }],
    isError: true,
  };
}

async function runTool(execute: () => Promise<unknown> | unknown) {
  try {
    return result(await execute());
  } catch (error) {
    return errorResult(error);
  }
}

/**
 * Creates an in-process MCP server for Claude Agent SDK queries.
 *
 * The SDK and zod are loaded lazily so enabling Claude does not add their
 * module evaluation cost to plugin startup when the provider is unused.
 */
export async function createClaudeObsidianMcpServer(
  app: App,
  getApproval: () => ApprovalCallback | null,
): Promise<McpSdkServerConfigWithInstance> {
  // The Claude SDK bundles the same Zod implementation it uses for its own
  // tool schemas and exposes it at runtime. Reusing it avoids shipping a
  // second copy of Zod in the Obsidian plugin bundle.
  const sdk = await import('@anthropic-ai/claude-agent-sdk');
  const { createSdkMcpServer, tool } = sdk;
  const { z } = sdk as typeof sdk & { z: typeof ZodModule.z };

  const canvasPlanSchema = z.object({
    nodeOps: z.array(z.unknown()).default([]),
    edgeOps: z.array(z.unknown()).default([]),
  });

  const canvasRead = tool(
    'canvas_read',
    'Read a vault-relative .canvas file as structured nodes and edges.',
    { path: z.string().min(1) },
    ({ path }) => runTool(() => executeObsidianCanvasRead(app, path)),
  );
  const canvasWritePreview = tool(
    'canvas_write_preview',
    'Validate and preview a .canvas diff without writing it.',
    { path: z.string().min(1), plan: canvasPlanSchema },
    ({ path, plan }) => runTool(() => executeObsidianCanvasWritePreview(app, path, plan)),
  );
  const canvasWrite = tool(
    'canvas_write',
    'Propose and apply a .canvas diff after explicit user approval.',
    { path: z.string().min(1), plan: canvasPlanSchema },
    ({ path, plan }) => runTool(() => executeObsidianCanvasWriteInteractive(app, getApproval, path, plan)),
  );
  const propertiesGet = tool(
    'properties_get',
    'Read frontmatter properties from a vault-relative Markdown file.',
    { path: z.string().min(1) },
    ({ path }) => runTool(() => executeObsidianPropertiesGet(app, path)),
  );
  const propertiesSet = tool(
    'properties_set',
    'Set or delete Markdown frontmatter properties after explicit user approval.',
    {
      path: z.string().min(1),
      set: z.record(z.string(), z.unknown()).optional(),
      delete: z.array(z.string()).optional(),
    },
    ({ path, set, delete: deleteKeys }) => runTool(() =>
      executeObsidianPropertiesSetInteractive(app, getApproval, path, { set, delete: deleteKeys }),
    ),
  );
  const linksGet = tool(
    'links_get',
    'Return outgoing, incoming, and unresolved wiki-link relationships for a file.',
    { path: z.string().min(1) },
    ({ path }) => runTool(() => executeObsidianLinksGet(app, path)),
  );
  const graphNeighbors = tool(
    'graph_neighbors',
    'Find linked vault neighbors with a depth cap of 3.',
    { path: z.string().min(1), depth: z.number().int().min(1).max(3).optional() },
    ({ path, depth }) => runTool(() => executeObsidianGraphNeighbors(app, path, depth)),
  );
  const dataviewQuery = tool(
    'dataview_query',
    'Run a read-only Dataview DQL query when Dataview is installed.',
    { query: z.string().min(1) },
    ({ query }) => runTool(() => executeObsidianDataviewQuery(app, query)),
  );
  const canvasUndo = tool(
    'canvas_undo',
    'Undo the most recent Claudian Plus Canvas write for a file. Fails safely if the canvas changed after the write.',
    { path: z.string().min(1) },
    ({ path }) => runTool(() => executeObsidianCanvasUndo(app, path)),
  );
  const vaultSearch = tool(
    'vault_search',
    'Search markdown notes across the vault by keyword, matching note titles, tags, and headings.',
    { query: z.string().min(1), limit: z.number().int().min(1).max(50).optional() },
    ({ query, limit }) => runTool(() => executeObsidianVaultSearch(app, query, limit)),
  );

  return createSdkMcpServer({
    name: 'obsidian',
    version: '1.0.0',
    instructions: 'Vault-scoped Obsidian tools. All paths are relative to the current vault; write operations require user approval.',
    tools: [
      canvasRead,
      canvasWritePreview,
      canvasWrite,
      canvasUndo,
      propertiesGet,
      propertiesSet,
      linksGet,
      graphNeighbors,
      dataviewQuery,
      vaultSearch,
    ],
  });
}
