import type { App } from 'obsidian';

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
import { isRecord } from '../../../utils/guards';
import type { CodexDynamicToolRegistration } from './CodexDynamicToolRegistry';

export const CODEX_OBSIDIAN_TOOL_NAMESPACE = 'obsidian';
export const CODEX_OBSIDIAN_TOOL_VERSION = 1;

const NAMESPACE_DESCRIPTION =
  'Safe, vault-scoped tools for reading and updating native Obsidian structures.';

function objectArguments(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error('Tool arguments must be a JSON object.');
  }
  return value;
}

function success(value: unknown) {
  return {
    success: true,
    contentItems: [{ type: 'inputText' as const, text: formatObsidianToolJson(value) }],
  };
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return {
    success: false,
    contentItems: [{ type: 'inputText' as const, text: message }],
  };
}

function registration(
  name: string,
  description: string,
  inputSchema: unknown,
  execute: (args: Record<string, unknown>) => Promise<unknown> | unknown,
): CodexDynamicToolRegistration {
  return {
    includeInThreadStart: true,
    namespace: {
      name: CODEX_OBSIDIAN_TOOL_NAMESPACE,
      description: NAMESPACE_DESCRIPTION,
    },
    tool: {
      type: 'function',
      name,
      description,
      inputSchema,
    },
    handler: async (params) => {
      try {
        return success(await execute(objectArguments(params.arguments)));
      } catch (error) {
        return failure(error);
      }
    },
  };
}

const CANVAS_PLAN_SCHEMA = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Vault-relative .canvas path.' },
    plan: {
      type: 'object',
      properties: { nodeOps: { type: 'array' }, edgeOps: { type: 'array' } },
      additionalProperties: false,
    },
  },
  required: ['path', 'plan'],
  additionalProperties: false,
};

/** Creates the Codex client-hosted Obsidian tools for a single vault. */
export function createCodexObsidianTools(
  app: App,
  getApproval: () => ApprovalCallback | null,
): CodexDynamicToolRegistration[] {
  const canvasRead = registration(
    'canvas_read',
    'Read a .canvas file as structured JSON nodes and edges. Paths are vault-relative.',
    {
      type: 'object',
      properties: { path: { type: 'string', description: 'Vault-relative .canvas path.' } },
      required: ['path'],
      additionalProperties: false,
    },
    (args) => executeObsidianCanvasRead(app, args.path),
  );

  const canvasWritePreview = registration(
    'canvas_write_preview',
    'Validate and preview a .canvas node/edge plan without writing it.',
    CANVAS_PLAN_SCHEMA,
    (args) => executeObsidianCanvasWritePreview(app, args.path, args.plan),
  );

  const canvasWrite = registration(
    'canvas_write',
    'Propose changes to a .canvas file. The user must approve a diff before anything is written.',
    CANVAS_PLAN_SCHEMA,
    (args) => executeObsidianCanvasWriteInteractive(app, getApproval, args.path, args.plan, args),
  );

  const propertiesGet = registration(
    'properties_get',
    'Read frontmatter properties from one markdown file. Paths are vault-relative.',
    {
      type: 'object',
      properties: { path: { type: 'string', description: 'Vault-relative markdown path.' } },
      required: ['path'],
      additionalProperties: false,
    },
    (args) => executeObsidianPropertiesGet(app, args.path),
  );

  const propertiesSet = registration(
    'properties_set',
    'Set or delete markdown frontmatter properties. The user must approve the proposed diff.',
    {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Vault-relative markdown path.' },
        set: { type: 'object', description: 'Properties to set or update.' },
        delete: { type: 'array', items: { type: 'string' }, description: 'Property names to delete.' },
      },
      required: ['path'],
      additionalProperties: false,
    },
    (args) => executeObsidianPropertiesSetInteractive(app, getApproval, args.path, args, args),
  );

  const linksGet = registration(
    'links_get',
    'Return outgoing, incoming, and unresolved wiki-link relationships for a vault file.',
    {
      type: 'object',
      properties: { path: { type: 'string', description: 'Vault-relative file path.' } },
      required: ['path'],
      additionalProperties: false,
    },
    (args) => executeObsidianLinksGet(app, args.path),
  );

  const graphNeighbors = registration(
    'graph_neighbors',
    'Find linked vault neighbors using metadataCache. Depth is capped at 3 to avoid scanning the whole vault.',
    {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Vault-relative file path.' },
        depth: { type: 'integer', minimum: 1, maximum: 3, default: 1 },
      },
      required: ['path'],
      additionalProperties: false,
    },
    (args) => executeObsidianGraphNeighbors(app, args.path, args.depth),
  );

  const dataviewQuery = registration(
    'dataview_query',
    'Run a read-only Dataview DQL query when the Dataview plugin is installed.',
    {
      type: 'object',
      properties: { query: { type: 'string', description: 'Dataview DQL query.' } },
      required: ['query'],
      additionalProperties: false,
    },
    (args) => executeObsidianDataviewQuery(app, args.query),
  );

  const canvasUndo = registration(
    'canvas_undo',
    'Undo the most recent Claudian Plus Canvas write for a file. Fails safely if the canvas changed after the write.',
    {
      type: 'object',
      properties: { path: { type: 'string', description: 'Vault-relative .canvas path.' } },
      required: ['path'],
      additionalProperties: false,
    },
    (args) => executeObsidianCanvasUndo(app, args.path),
  );

  const vaultSearch = registration(
    'vault_search',
    'Search markdown notes across the vault by keyword, matching note titles, tags, and headings.',
    {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search keyword or terms.' },
        limit: { type: 'number', description: 'Maximum number of note matches to return (default 20).' },
      },
      required: ['query'],
      additionalProperties: false,
    },
    (args) => executeObsidianVaultSearch(app, args.query, args.limit),
  );

  return [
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
  ];
}
