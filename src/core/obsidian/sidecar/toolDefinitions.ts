export interface PortableToolDefinition {
  name: string;
  description: string;
  schema: Record<string, unknown>;
}

export const TOOL_DEFINITIONS: readonly PortableToolDefinition[] = [
  {
    name: 'canvas_read',
    description: 'Read a vault-relative .canvas file as structured nodes and edges.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 } }, required: ['path'], additionalProperties: false },
  },
  {
    name: 'canvas_write_preview',
    description: 'Preview and validate a Canvas node/edge plan without writing it.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 }, plan: { type: 'object' } }, required: ['path', 'plan'], additionalProperties: false },
  },
  {
    name: 'canvas_write',
    description: 'Apply a Canvas node/edge plan. The host must approve this write before execution.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 }, plan: { type: 'object' } }, required: ['path', 'plan'], additionalProperties: false },
  },
  {
    name: 'properties_get',
    description: 'Read frontmatter properties from a vault-relative Markdown file.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 } }, required: ['path'], additionalProperties: false },
  },
  {
    name: 'properties_set',
    description: 'Set or delete Markdown frontmatter properties. The host must approve this write before execution.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 }, set: { type: 'object' }, delete: { type: 'array', items: { type: 'string' } } }, required: ['path'], additionalProperties: false },
  },
  {
    name: 'links_get',
    description: 'Return outgoing, incoming, and unresolved wiki-link relationships for a file.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 } }, required: ['path'], additionalProperties: false },
  },
  {
    name: 'graph_neighbors',
    description: 'Find linked vault neighbors with a depth cap of three.',
    schema: { type: 'object', properties: { path: { type: 'string', minLength: 1 }, depth: { type: 'integer', minimum: 1, maximum: 3 } }, required: ['path'], additionalProperties: false },
  },
  {
    name: 'dataview_query',
    description: 'Run a read-only, frontmatter-backed Dataview-compatible query over Markdown files.',
    schema: { type: 'object', properties: { query: { type: 'string', minLength: 1 } }, required: ['query'], additionalProperties: false },
  },
];

export const PORTABLE_OBSIDIAN_TOOL_NAMES = TOOL_DEFINITIONS.map((tool) => tool.name);

export function isWriteTool(name: string): boolean {
  return name === 'canvas_write' || name === 'properties_set';
}
