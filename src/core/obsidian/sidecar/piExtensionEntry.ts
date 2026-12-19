import { dispatchTool, jsonText } from './operations';
import { TOOL_DEFINITIONS } from './toolDefinitions';

interface TypeBoxModule {
  Type: {
    Object(props?: Record<string, unknown>): unknown;
    String(opts?: Record<string, unknown>): unknown;
    Record(key: unknown, val: unknown): unknown;
    Array(item: unknown): unknown;
    Integer(opts?: Record<string, unknown>): unknown;
    Optional(schema: unknown): unknown;
    Unknown(): unknown;
  };
}

interface PiHostContext {
  hasUI: boolean;
  cwd: string;
  ui: {
    confirm(title: string, message: string): Promise<boolean>;
  };
}

interface PiPluginApi {
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    parameters: unknown;
    execute(
      toolCallId: string,
      params: Record<string, unknown>,
      signal: AbortSignal,
      onUpdate: unknown,
      ctx: PiHostContext,
    ): Promise<unknown>;
  }): void;
}

async function loadTypeBox(): Promise<TypeBoxModule> {
  try {
    return await import('typebox');
  } catch {
    return await import('@sinclair/typebox');
  }
}

const { Type } = await loadTypeBox();

const schemas: Record<string, unknown> = {
  canvas_read: Type.Object({ path: Type.String({ minLength: 1 }) }),
  canvas_write_preview: Type.Object({ path: Type.String({ minLength: 1 }), plan: Type.Record(Type.String(), Type.Unknown()) }),
  canvas_write: Type.Object({ path: Type.String({ minLength: 1 }), plan: Type.Record(Type.String(), Type.Unknown()) }),
  properties_get: Type.Object({ path: Type.String({ minLength: 1 }) }),
  properties_set: Type.Object({
    path: Type.String({ minLength: 1 }),
    set: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    delete: Type.Optional(Type.Array(Type.String())),
  }),
  links_get: Type.Object({ path: Type.String({ minLength: 1 }) }),
  graph_neighbors: Type.Object({
    path: Type.String({ minLength: 1 }),
    depth: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })),
  }),
  dataview_query: Type.Object({ query: Type.String({ minLength: 1 }) }),
};

function schemaFor(name: string): unknown {
  return schemas[name] || Type.Object({});
}

function result(value: unknown, details: Record<string, unknown> = {}) {
  return { content: [{ type: 'text', text: jsonText(value) }], details };
}

async function approve(ctx: PiHostContext, name: string, input: Record<string, unknown>): Promise<boolean> {
  if (!ctx.hasUI) throw new Error(`${name} requires confirmation, but the host has no UI.`);
  const title = name === 'canvas_write' ? 'Confirm Canvas write' : 'Confirm Properties write';
  const summary = name === 'canvas_write' ? 'Apply the proposed Canvas changes?' : 'Apply the proposed frontmatter changes?';
  return ctx.ui.confirm(title, `${summary}\n\n${JSON.stringify(input, null, 2)}`);
}

export default function registerObsidianTools(pi: PiPluginApi): void {
  for (const definition of TOOL_DEFINITIONS) {
    pi.registerTool({
      name: `obsidian_${definition.name}`,
      label: `Obsidian: ${definition.name}`,
      description: definition.description,
      parameters: schemaFor(definition.name),
      async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
        if (definition.name === 'canvas_write' || definition.name === 'properties_set') {
          if (!(await approve(ctx, definition.name, params))) {
            return result({ cancelled: true }, { cancelled: true });
          }
        }
        return result(await dispatchTool(ctx.cwd, definition.name, params, true));
      },
    });
  }
}
