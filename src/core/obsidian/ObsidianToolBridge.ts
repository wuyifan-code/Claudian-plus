import { randomBytes } from 'node:crypto';
import * as http from 'node:http';

import type { App } from 'obsidian';

import { isRecord } from '../../utils/guards';
import {
  executeObsidianCanvasRead,
  executeObsidianCanvasUndo,
  executeObsidianCanvasWriteApproved,
  executeObsidianCanvasWritePreview,
  executeObsidianDataviewQuery,
  executeObsidianGraphNeighbors,
  executeObsidianLinksGet,
  executeObsidianPropertiesGet,
  executeObsidianPropertiesSetApproved,
  executeObsidianVaultSearch,
  NativeToolUnavailableError,
} from './obsidianToolKernel';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

export interface ObsidianToolBridgeHandle {
  url: string;
  token: string;
}

export interface ObsidianToolBridgeRequest {
  name: string;
  arguments?: Record<string, unknown>;
  approved?: boolean;
}

export interface ObsidianToolBridgeSuccess {
  ok: true;
  result: unknown;
  source: 'native';
}

export interface ObsidianToolBridgeError {
  ok: false;
  error: {
    code: string;
    message: string;
  };
}

export type ObsidianToolBridgeResponse = ObsidianToolBridgeSuccess | ObsidianToolBridgeError;

/**
 * Loopback-only bridge for providers that run outside Obsidian's JS process.
 *
 * The bridge is intentionally short-lived and token protected. It is started
 * lazily by the plugin and is only advertised to a provider subprocess for
 * the duration of that runtime. The provider keeps the existing file-backed
 * implementation as a fallback when the bridge is unavailable.
 */
export class ObsidianToolBridge {
  private server: http.Server | null = null;
  private handle: ObsidianToolBridgeHandle | null = null;
  private startPromise: Promise<ObsidianToolBridgeHandle> | null = null;

  constructor(private readonly app: App) {}

  async start(): Promise<ObsidianToolBridgeHandle> {
    if (this.handle && this.server) return this.handle;
    if (this.startPromise) return this.startPromise;

    this.startPromise = new Promise<ObsidianToolBridgeHandle>((resolve, reject) => {
      const token = randomBytes(32).toString('hex');
      const server = http.createServer((request, response) => {
        void this.handleRequest(request, response);
      });
      const fail = (error: Error) => {
        server.removeAllListeners();
        reject(error);
      };
      server.once('error', fail);
      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          fail(new Error('Obsidian tool bridge failed to acquire a loopback port.'));
          return;
        }
        this.server = server;
        this.handle = { url: `http://127.0.0.1:${address.port}`, token };
        server.removeListener('error', fail);
        resolve(this.handle);
      });
    }).finally(() => {
      this.startPromise = null;
    });

    return this.startPromise;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    this.handle = null;
    this.startPromise = null;
    if (!server) return;
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
  }

  private async handleRequest(request: http.IncomingMessage, response: http.ServerResponse): Promise<void> {
    if (request.method !== 'POST' || request.url !== '/tools/call') {
      this.writeResponse(response, 404, {
        ok: false,
        error: { code: 'NOT_FOUND', message: 'Obsidian tool bridge endpoint not found.' },
      });
      return;
    }
    if (!this.isAuthorized(request)) {
      this.writeResponse(response, 401, {
        ok: false,
        error: { code: 'UNAUTHORIZED', message: 'Invalid Obsidian tool bridge token.' },
      });
      return;
    }

    try {
      const body = await readRequestBody(request);
      const parsed = JSON.parse(body) as unknown;
      const result = await this.dispatch(parseBridgeRequest(parsed));
      this.writeResponse(response, 200, { ok: true, result, source: 'native' });
    } catch (error) {
      const bridgeError = toBridgeError(error);
      this.writeResponse(response, bridgeError.code === 'NATIVE_UNAVAILABLE' ? 501 : 400, {
        ok: false,
        error: bridgeError,
      });
    }
  }

  private isAuthorized(request: http.IncomingMessage): boolean {
    const token = this.handle?.token;
    if (!token) return false;
    const authorization = request.headers.authorization;
    return authorization === `Bearer ${token}` || request.headers['x-claudian-plus-token'] === token;
  }

  async execute(request: ObsidianToolBridgeRequest): Promise<unknown> {
    return this.dispatch(request);
  }

  private async dispatch(request: ObsidianToolBridgeRequest): Promise<unknown> {
    const input = request.arguments ?? {};
    switch (request.name) {
      case 'canvas_read':
        return executeObsidianCanvasRead(this.app, input.path);
      case 'canvas_write_preview':
        return executeObsidianCanvasWritePreview(this.app, input.path, input.plan);
      case 'canvas_write':
        requireApproved(request);
        return executeObsidianCanvasWriteApproved(this.app, input.path, input.plan);
      case 'properties_get':
        return executeObsidianPropertiesGet(this.app, input.path);
      case 'properties_set':
        requireApproved(request);
        return executeObsidianPropertiesSetApproved(this.app, input.path, input);
      case 'links_get':
        return executeObsidianLinksGet(this.app, input.path);
      case 'graph_neighbors':
        return executeObsidianGraphNeighbors(this.app, input.path, input.depth);
      case 'dataview_query':
        return executeObsidianDataviewQuery(this.app, input.query);
      case 'canvas_undo':
        return executeObsidianCanvasUndo(this.app, input.path);
      case 'vault_search':
        return executeObsidianVaultSearch(this.app, input.query, input.limit);
      default:
        throw new Error(`Unknown Obsidian tool: ${request.name}`);
    }
  }

  private writeResponse(response: http.ServerResponse, statusCode: number, body: ObsidianToolBridgeResponse): void {
    response.statusCode = statusCode;
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify(body));
  }
}

async function readRequestBody(request: http.IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: string[] = [];
  for await (const chunk of request) {
    const text = typeof chunk === 'string'
      ? chunk
      : Buffer.from(chunk as Uint8Array).toString('utf8');
    size += Buffer.byteLength(text, 'utf8');
    if (size > MAX_BODY_BYTES) throw new Error('Obsidian tool bridge request is too large.');
    chunks.push(text);
  }
  return chunks.join('');
}

function parseBridgeRequest(value: unknown): ObsidianToolBridgeRequest {
  if (!isRecord(value) || typeof value.name !== 'string' || !value.name.trim()) {
    throw new Error('Bridge request requires a tool name.');
  }
  if (value.arguments !== undefined && !isRecord(value.arguments)) {
    throw new Error('Bridge request arguments must be an object.');
  }
  return {
    name: value.name.trim(),
    arguments: value.arguments,
    approved: value.approved === true,
  };
}

function requireApproved(request: ObsidianToolBridgeRequest): void {
  if (request.approved !== true) {
    throw new Error('Write operation requires explicit provider approval.');
  }
}

function toBridgeError(error: unknown): { code: string; message: string } {
  if (error instanceof NativeToolUnavailableError) return { code: error.code, message: error.message };
  return { code: 'TOOL_ERROR', message: error instanceof Error ? error.message : String(error) };
}
