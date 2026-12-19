import * as path from 'node:path';
import * as readline from 'node:readline';

import { dispatchTool, jsonText } from './operations';
import { TOOL_DEFINITIONS } from './toolDefinitions';

const root = path.resolve(
  process.env.CLAUDIAN_PLUS_VAULT_ROOT
    || process.env.CLAUDIAN_VAULT_ROOT
    || process.argv[2]
    || process.cwd(),
);

const tools = TOOL_DEFINITIONS.map(({ name, description, schema }) => ({
  name,
  description,
  inputSchema: schema,
}));

const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

function write(message: Record<string, unknown>): void {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function textResult(value: unknown, isError: boolean) {
  return {
    content: [{ type: 'text', text: jsonText(value) }],
    ...(isError ? { isError: true } : {}),
  };
}

interface RpcMessage {
  jsonrpc?: string;
  id?: string | number;
  method?: string;
  params?: {
    protocolVersion?: string;
    name?: string;
    arguments?: Record<string, unknown>;
  };
}

async function handle(message: RpcMessage): Promise<void> {
  if (!message || message.jsonrpc !== '2.0' || message.id === undefined) return;
  try {
    if (message.method === 'initialize') {
      const requestedVersion = message.params?.protocolVersion ?? '';
      const protocolVersion = SUPPORTED_PROTOCOLS.has(requestedVersion) ? requestedVersion : '2024-11-05';
      write({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'claudian-plus-obsidian', version: '1.0.0' },
        },
      });
      return;
    }
    if (message.method === 'tools/list') {
      write({ jsonrpc: '2.0', id: message.id, result: { tools } });
      return;
    }
    if (message.method === 'tools/call') {
      const name = message.params?.name ?? '';
      const input = message.params?.arguments ?? {};
      const value = await dispatchTool(root, name, input, true);
      write({ jsonrpc: '2.0', id: message.id, result: textResult(value, false) });
      return;
    }
    write({
      jsonrpc: '2.0',
      id: message.id,
      error: { code: -32601, message: `Method not found: ${message.method}` },
    });
  } catch (error) {
    write({
      jsonrpc: '2.0',
      id: message.id,
      result: textResult(error instanceof Error ? error.message : String(error), true),
    });
  }
}

const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
input.on('line', (line: string) => {
  try {
    void handle(JSON.parse(line) as RpcMessage);
  } catch (error) {
    process.stderr.write(`${String(error)}\n`);
  }
});
