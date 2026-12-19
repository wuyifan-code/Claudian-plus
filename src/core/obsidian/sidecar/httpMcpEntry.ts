import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as path from 'node:path';

import { dispatchTool, jsonText } from './operations';
import { isWriteTool, TOOL_DEFINITIONS } from './toolDefinitions';

const root = path.resolve(
  process.env.CLAUDIAN_PLUS_VAULT_ROOT
    || process.env.CLAUDIAN_VAULT_ROOT
    || process.argv[2]
    || process.cwd(),
);
const port = Number(process.env.CLAUDIAN_PLUS_OBSIDIAN_HTTP_PORT) || 0;
const authToken = process.env.CLAUDIAN_PLUS_OBSIDIAN_MCP_TOKEN || '';

const tools = TOOL_DEFINITIONS.map(({ name, description, schema }) => ({
  name,
  description,
  inputSchema: schema,
  annotations: isWriteTool(name)
    ? { destructiveHint: true, readOnlyHint: false }
    : { readOnlyHint: true },
}));

const SUPPORTED_PROTOCOLS = new Set(['2025-06-18', '2025-03-26', '2024-11-05']);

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

async function handleRpc(message: RpcMessage): Promise<Record<string, unknown>> {
  const respond = (payload: Record<string, unknown>) => ({ jsonrpc: '2.0', id: message.id, ...payload });
  if (!message || message.jsonrpc !== '2.0') {
    return respond({ error: { code: -32600, message: 'Invalid Request' } });
  }
  if (message.method === 'initialize') {
    const requestedVersion = message.params?.protocolVersion ?? '';
    const protocolVersion = SUPPORTED_PROTOCOLS.has(requestedVersion) ? requestedVersion : '2024-11-05';
    return respond({
      result: {
        protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'claudian-plus-obsidian', version: '1.0.0' },
      },
    });
  }
  if (message.method === 'tools/list') {
    return respond({ result: { tools } });
  }
  if (message.method === 'tools/call') {
    const name = message.params?.name ?? '';
    const input = message.params?.arguments ?? {};
    try {
      const value = await dispatchTool(root, name, input, true);
      return respond({ result: textResult(value, false) });
    } catch (error) {
      return respond({ result: textResult(error instanceof Error ? error.message : String(error), true) });
    }
  }
  return respond({ error: { code: -32601, message: `Method not found: ${message.method}` } });
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function sendSse(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
  });
  res.end(`event: message\ndata: ${JSON.stringify(body)}\n\n`);
}

async function handleHttpRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
): Promise<void> {
  try {
    if (process.env.CLAUDIAN_PLUS_OBSIDIAN_MCP_DEBUG) {
      const line = `MCP request: ${req.method} ${req.url} accept=${req.headers.accept || ''}\n`;
      process.stderr.write(line);
      const debugFile = process.env.CLAUDIAN_PLUS_OBSIDIAN_MCP_DEBUG_FILE;
      if (debugFile) {
        fs.appendFile(debugFile, line, 'utf8').catch(() => {});
      }
    }
    if (req.url !== '/mcp') {
      sendJson(res, 404, { error: { code: -32601, message: `Not found: ${req.url}` } });
      return;
    }
    if (req.method === 'DELETE') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { allow: 'POST, DELETE' });
      res.end();
      return;
    }
    if (authToken && req.headers.authorization !== `Bearer ${authToken}`) {
      sendJson(res, 401, { error: { code: -32001, message: 'Unauthorized' } });
      return;
    }
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
    }
    let message: RpcMessage;
    try {
      message = JSON.parse(raw) as RpcMessage;
    } catch {
      sendJson(res, 400, { error: { code: -32700, message: 'Parse error' } });
      return;
    }
    if (message.id === undefined) {
      res.writeHead(202);
      res.end();
      return;
    }
    const response = await handleRpc(message);
    const wantsSse = (req.headers.accept || '').includes('text/event-stream');
    if (wantsSse) {
      sendSse(res, 200, response);
    } else {
      sendJson(res, 200, response);
    }
  } catch (error) {
    sendJson(res, 500, { error: { code: -32603, message: error instanceof Error ? error.message : String(error) } });
  }
}

const server = http.createServer((req, res) => {
  void handleHttpRequest(req, res);
});

server.listen(port, '127.0.0.1', () => {
  const addr = server.address();
  const listeningPort = typeof addr === 'object' && addr ? addr.port : 0;
  process.stdout.write(`CLAUDIAN_PLUS_OBSIDIAN_MCP_READY port=${listeningPort}\n`);
});

process.on('SIGTERM', () => {
  server.close(() => process.exit(0));
});
