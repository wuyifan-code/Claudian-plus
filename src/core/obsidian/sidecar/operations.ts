import * as fs from 'node:fs/promises';
import * as path from 'node:path';

const MAX_RESULT_CHARS = 60000;
const MAX_WRITE_OPERATIONS = 100;
const IGNORED_DIRS = new Set(['node_modules']);

interface NativeBridgeResponse {
  ok?: boolean;
  result?: unknown;
  error?: { code?: string; message?: string };
}

class NativeBridgeError extends Error {
  readonly nativeBridge = true;
}

function getNativeBridgeConfig(): { url: string; token: string } {
  if (typeof process === 'undefined') {
    return { url: '', token: '' };
  }
  return {
    url: process.env.CLAUDIAN_PLUS_OBSIDIAN_BRIDGE_URL || process.env.CLAUDIAN_OBSIDIAN_BRIDGE_URL || '',
    token: process.env.CLAUDIAN_PLUS_OBSIDIAN_BRIDGE_TOKEN || process.env.CLAUDIAN_OBSIDIAN_BRIDGE_TOKEN || '',
  };
}

export async function tryNativeBridge(
  name: string,
  input: Record<string, unknown>,
  approved: boolean,
): Promise<{ handled: boolean; value?: unknown }> {
  const { url, token } = getNativeBridgeConfig();
  if (!url || !token || typeof fetch !== 'function') {
    return { handled: false };
  }
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/tools/call`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ name, arguments: input, approved: approved === true }),
    });
    const payload = (await response.json()) as NativeBridgeResponse;
    if (payload && payload.ok === true) {
      return { handled: true, value: payload.result };
    }
    if (payload?.error?.code === 'NATIVE_UNAVAILABLE') {
      return { handled: false };
    }
    throw new NativeBridgeError(payload?.error?.message || 'Native Obsidian bridge request failed.');
  } catch (error) {
    if (error instanceof NativeBridgeError) {
      throw error;
    }
    return { handled: false };
  }
}

export function jsonText(value: unknown): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(value, null, 2);
  } catch {
    serialized = String(value);
  }
  return serialized.length <= MAX_RESULT_CHARS
    ? serialized
    : `${serialized.slice(0, MAX_RESULT_CHARS)}\n... [result truncated]`;
}

function safeRelative(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('path must be a non-empty string.');
  }
  const value = raw.trim().replace(/\\/g, '/');
  if (
    value.startsWith('/')
    || /^[A-Za-z]:\//.test(value)
    || value.startsWith('\\')
    || value.split('/').some((part) => part === '..')
    || value.includes('\0')
  ) {
    throw new Error('path must be relative to the current vault.');
  }
  const normalized = value.replace(/^\.\//, '').replace(/\/{2,}/g, '/');
  if (!normalized) {
    throw new Error('path must not be empty.');
  }
  return normalized;
}

function absolute(root: string, raw: unknown): { relative: string; absolute: string } {
  const relative = safeRelative(raw);
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(resolvedRoot, relative);
  const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : resolvedRoot + path.sep;
  if (resolved !== resolvedRoot && !resolved.startsWith(prefix)) {
    throw new Error('path escapes the vault.');
  }
  return { relative, absolute: resolved };
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath);
    return true;
  } catch {
    return false;
  }
}

async function readText(
  root: string,
  rawPath: unknown,
): Promise<{ relative: string; absolute: string; text: string }> {
  const target = absolute(root, rawPath);
  return { ...target, text: await fs.readFile(target.absolute, 'utf8') };
}

async function walk(root: string, current = ''): Promise<string[]> {
  const directory = path.join(root, current);
  let entries;
  try {
    entries = await fs.readdir(directory, { withFileTypes: true });
  } catch {
    return [];
  }
  const result: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.isDirectory()) continue;
    if (entry.isDirectory() && IGNORED_DIRS.has(entry.name)) continue;
    const relative = current ? path.posix.join(current.replace(/\\/g, '/'), entry.name) : entry.name;
    if (entry.isDirectory()) {
      result.push(...(await walk(root, relative)));
    } else {
      result.push(relative.replace(/\\/g, '/'));
    }
  }
  return result;
}

type FrontmatterPrimitive = string | number | boolean | null;
type FrontmatterScalar = FrontmatterPrimitive | FrontmatterPrimitive[];

function parseScalar(value: string): FrontmatterScalar {
  const trimmed = value.trim();
  if (!trimmed) return '';
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return trimmed
      .slice(1, -1)
      .split(',')
      .map((item) => parseScalar(item))
      .filter((item): item is FrontmatterPrimitive => !Array.isArray(item) && item !== '');
  }
  return trimmed;
}

interface ParsedFrontmatter {
  values: Record<string, FrontmatterScalar>;
  start: number;
  end: number;
  lines: string[];
}

function parseFrontmatter(text: string): ParsedFrontmatter {
  if (!text.startsWith('---')) return { values: {}, start: -1, end: -1, lines: [] };
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { values: {}, start: -1, end: -1, lines: [] };
  let end = -1;
  for (let index = 1; index < lines.length; index += 1) {
    const trimmed = lines[index]?.trim();
    if (trimmed === '---' || trimmed === '...') {
      end = index;
      break;
    }
  }
  if (end < 0) return { values: {}, start: -1, end: -1, lines: [] };

  const values: Record<string, FrontmatterScalar> = {};
  let currentListKey: string | null = null;
  for (const line of lines.slice(1, end)) {
    const listItem = line.match(/^\s+-\s+(.+)$/);
    if (listItem && currentListKey) {
      const current = values[currentListKey];
      const existing: FrontmatterPrimitive[] = Array.isArray(current) ? [...current] : [];
      const item = parseScalar(listItem[1]);
      if (!Array.isArray(item)) {
        existing.push(item);
      }
      values[currentListKey] = existing;
      continue;
    }
    const match = line.match(/^([^:#][^:]*):\s*(.*)$/);
    if (!match) {
      currentListKey = null;
      continue;
    }
    const key = match[1].trim();
    const rawValue = match[2];
    values[key] = rawValue ? parseScalar(rawValue) : [];
    currentListKey = rawValue ? null : key;
  }
  return { values, start: 0, end, lines };
}

function yamlValue(value: unknown): string {
  if (Array.isArray(value)) return value.length === 0 ? '[]' : JSON.stringify(value);
  if (value === null) return 'null';
  if (typeof value === 'string' && /^[A-Za-z0-9_./-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

function rewriteFrontmatter(
  text: string,
  operation: { set?: Record<string, unknown>; delete?: string[] },
): string {
  const parsed = parseFrontmatter(text);
  const values: Record<string, unknown> = { ...parsed.values };
  for (const [key, value] of Object.entries(operation.set || {})) {
    values[key] = value;
  }
  for (const key of operation.delete || []) {
    delete values[key];
  }
  const lines = ['---'];
  for (const [key, value] of Object.entries(values)) {
    if (Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === 'string')) {
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(`  - ${yamlValue(item)}`);
      }
    } else {
      lines.push(`${key}: ${yamlValue(value)}`);
    }
  }
  lines.push('---');
  if (parsed.start < 0) return `${lines.join('\n')}\n${text}`;
  const body = parsed.lines.slice(parsed.end + 1).join('\n').replace(/^\n+/, '');
  return `${lines.join('\n')}\n${body ? `\n${body}` : ''}`;
}

function extractWikiLinks(text: string): string[] {
  const links: string[] = [];
  const pattern = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    let target = match[1].trim().replace(/\\/g, '/');
    if (!target) continue;
    if (!target.toLowerCase().endsWith('.md')) target += '.md';
    links.push(target);
  }
  return [...new Set(links)];
}

async function markdownFiles(root: string): Promise<string[]> {
  return (await walk(root)).filter((file) => file.toLowerCase().endsWith('.md'));
}

async function buildLinkIndex(
  root: string,
): Promise<{ outgoing: Record<string, string[]>; incoming: Record<string, string[]> }> {
  const files = await markdownFiles(root);
  const outgoing: Record<string, string[]> = {};
  for (const file of files) {
    const { text } = await readText(root, file);
    outgoing[file] = extractWikiLinks(text);
  }
  const incoming: Record<string, string[]> = {};
  for (const [source, targets] of Object.entries(outgoing)) {
    for (const target of targets) {
      if (!incoming[target]) incoming[target] = [];
      incoming[target].push(source);
    }
  }
  return { outgoing, incoming };
}

function graphNeighbors(
  index: { outgoing: Record<string, string[]>; incoming: Record<string, string[]> },
  startPath: string,
  depth: unknown,
): Array<{ path: string; distance: number }> {
  const numericDepth = typeof depth === 'number' ? depth : Number.NaN;
  const maxDepth = Math.max(1, Math.min(3, Number.isFinite(numericDepth) ? Math.floor(numericDepth) : 1));
  const adjacency = new Map<string, Set<string>>();
  const add = (from: string, to: string) => {
    const values = adjacency.get(from) || new Set<string>();
    values.add(to);
    adjacency.set(from, values);
  };
  for (const [source, targets] of Object.entries(index.outgoing)) {
    for (const target of targets) {
      add(source, target);
      add(target, source);
    }
  }
  const visited = new Map<string, number>([[startPath, 0]]);
  const queue = [startPath];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const distance = visited.get(current) ?? 0;
    if (distance >= maxDepth) continue;
    for (const neighbor of adjacency.get(current) || []) {
      if (!visited.has(neighbor)) {
        visited.set(neighbor, distance + 1);
        queue.push(neighbor);
      }
    }
  }
  return [...visited.entries()]
    .filter(([file]) => file !== startPath)
    .map(([file, distance]) => ({ path: file, distance }));
}

interface CanvasNodeRecord {
  id: string;
  type?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  [key: string]: unknown;
}

interface CanvasEdgeRecord {
  id: string;
  fromNode: string;
  toNode: string;
  [key: string]: unknown;
}

interface CanvasData {
  nodes: CanvasNodeRecord[];
  edges: CanvasEdgeRecord[];
}

interface CanvasPlan {
  nodeOps?: Array<{ action: string; node?: CanvasNodeRecord }>;
  edgeOps?: Array<{ action: string; edge?: CanvasEdgeRecord }>;
}

function validateCanvas(data: unknown, canvasPath: string): CanvasData {
  if (
    !data
    || typeof data !== 'object'
    || !Array.isArray((data as CanvasData).nodes)
    || !Array.isArray((data as CanvasData).edges)
  ) {
    throw new Error(`Invalid Canvas file: ${canvasPath}`);
  }
  return data as CanvasData;
}

async function canvasRead(root: string, input: Record<string, unknown>) {
  const target = absolute(root, input.path);
  if (!target.relative.toLowerCase().endsWith('.canvas')) {
    throw new Error('Canvas path must end with .canvas.');
  }
  const raw: unknown = JSON.parse(await fs.readFile(target.absolute, 'utf8'));
  const data = validateCanvas(raw, target.relative);
  return { path: target.relative, data };
}

function applyCanvasPlan(current: CanvasData, plan: CanvasPlan): CanvasData {
  const nodeOps = Array.isArray(plan.nodeOps) ? plan.nodeOps : [];
  const edgeOps = Array.isArray(plan.edgeOps) ? plan.edgeOps : [];
  if (nodeOps.length + edgeOps.length > MAX_WRITE_OPERATIONS) {
    throw new Error('Canvas write operation limit exceeded.');
  }
  const next: CanvasData = { nodes: [...current.nodes], edges: [...current.edges] };
  for (const op of nodeOps) {
    if (!op || !op.node || typeof op.node.id !== 'string') {
      throw new Error('Invalid Canvas node operation.');
    }
    const index = next.nodes.findIndex((node) => node.id === op.node!.id);
    if (op.action === 'add') {
      if (index >= 0) throw new Error(`Canvas node already exists: ${op.node.id}`);
      next.nodes.push({ type: 'text', x: 0, y: 0, width: 300, height: 100, ...op.node });
    } else if (op.action === 'update') {
      if (index < 0) throw new Error(`Canvas node not found: ${op.node.id}`);
      next.nodes[index] = { ...next.nodes[index], ...op.node };
    } else if (op.action === 'delete') {
      if (index < 0) throw new Error(`Canvas node not found: ${op.node.id}`);
      const removedId = op.node.id;
      next.nodes.splice(index, 1);
      next.edges = next.edges.filter((edge) => edge.fromNode !== removedId && edge.toNode !== removedId);
    } else {
      throw new Error('Unsupported Canvas node action.');
    }
  }
  for (const op of edgeOps) {
    if (!op || !op.edge || typeof op.edge.id !== 'string') {
      throw new Error('Invalid Canvas edge operation.');
    }
    const index = next.edges.findIndex((edge) => edge.id === op.edge!.id);
    if (op.action === 'add') {
      if (index >= 0) throw new Error(`Canvas edge already exists: ${op.edge.id}`);
      const edge = op.edge;
      if (!next.nodes.some((node) => node.id === edge.fromNode) || !next.nodes.some((node) => node.id === edge.toNode)) {
        throw new Error('Canvas edge endpoints must exist.');
      }
      next.edges.push(edge);
    } else if (op.action === 'delete') {
      if (index < 0) throw new Error(`Canvas edge not found: ${op.edge.id}`);
      next.edges.splice(index, 1);
    } else {
      throw new Error('Unsupported Canvas edge action.');
    }
  }
  return next;
}

async function canvasWritePreview(root: string, input: Record<string, unknown>) {
  const target = absolute(root, input.path);
  if (!target.relative.toLowerCase().endsWith('.canvas')) {
    throw new Error('Canvas path must end with .canvas.');
  }
  const current = validateCanvas(JSON.parse(await fs.readFile(target.absolute, 'utf8')), target.relative);
  const plan = (input.plan && typeof input.plan === 'object' ? input.plan : {}) as CanvasPlan;
  const next = applyCanvasPlan(current, plan);
  return {
    path: target.relative,
    preview: true,
    nodeCountBefore: current.nodes.length,
    nodeCountAfter: next.nodes.length,
    edgeCountBefore: current.edges.length,
    edgeCountAfter: next.edges.length,
    operations: {
      nodeOps: Array.isArray(plan.nodeOps) ? plan.nodeOps.length : 0,
      edgeOps: Array.isArray(plan.edgeOps) ? plan.edgeOps.length : 0,
    },
  };
}

async function canvasWrite(root: string, input: Record<string, unknown>) {
  const target = absolute(root, input.path);
  if (!target.relative.toLowerCase().endsWith('.canvas')) {
    throw new Error('Canvas path must end with .canvas.');
  }
  const current = validateCanvas(JSON.parse(await fs.readFile(target.absolute, 'utf8')), target.relative);
  const plan = (input.plan && typeof input.plan === 'object' ? input.plan : {}) as CanvasPlan;
  const next = applyCanvasPlan(current, plan);
  await fs.writeFile(target.absolute, `${JSON.stringify(next, null, '\t')}\n`, 'utf8');
  return { path: target.relative, applied: true, nodeCount: next.nodes.length, edgeCount: next.edges.length };
}

async function propertiesGet(root: string, input: Record<string, unknown>) {
  const target = await readText(root, input.path);
  if (!target.relative.toLowerCase().endsWith('.md')) {
    throw new Error('Properties require a Markdown file.');
  }
  const parsed = parseFrontmatter(target.text);
  return { path: target.relative, frontmatter: parsed.values };
}

async function propertiesSet(root: string, input: Record<string, unknown>) {
  const target = await readText(root, input.path);
  if (!target.relative.toLowerCase().endsWith('.md')) {
    throw new Error('Properties require a Markdown file.');
  }
  if (target.relative.split('/').some((part) => part.toLowerCase() === 'templates')) {
    throw new Error('Properties writes are disabled inside templates/.');
  }
  const setRecord = (input.set && typeof input.set === 'object' && !Array.isArray(input.set))
    ? (input.set as Record<string, unknown>)
    : {};
  const deleteKeys = Array.isArray(input.delete)
    ? input.delete.filter((k): k is string => typeof k === 'string')
    : [];
  const next = rewriteFrontmatter(target.text, { set: setRecord, delete: deleteKeys });
  await fs.writeFile(target.absolute, next, 'utf8');
  return { path: target.relative, applied: true };
}

async function linksGet(root: string, input: Record<string, unknown>) {
  const target = absolute(root, input.path);
  if (!(await exists(target.absolute))) {
    throw new Error(`File not found: ${target.relative}`);
  }
  const index = await buildLinkIndex(root);
  return {
    path: target.relative,
    outgoing: (index.outgoing[target.relative] || []).map((targetPath) => ({ target: targetPath, linkCount: 1 })),
    incoming: (index.incoming[target.relative] || []).map((sourcePath) => ({ source: sourcePath, linkCount: 1 })),
    unresolved: (index.outgoing[target.relative] || []).filter((targetPath) => !index.outgoing[targetPath]),
  };
}

async function dataviewQuery(root: string, input: Record<string, unknown>) {
  const query = typeof input.query === 'string' ? input.query.trim() : '';
  if (!query) throw new Error('query must be a non-empty string.');
  const fromMatch = query.match(/\bFROM\s+["']([^"']+)["']/i);
  const folder = fromMatch ? fromMatch[1].replace(/\\/g, '/').replace(/^\//, '') : '';
  const files = (await markdownFiles(root)).filter(
    (file) => !folder || file.startsWith(`${folder}/`) || file === folder,
  );
  const rows: Array<Record<string, unknown>> = [];
  for (const file of files.slice(0, 500)) {
    const { text } = await readText(root, file);
    const parsed = parseFrontmatter(text);
    rows.push({ path: file, name: path.basename(file, path.extname(file)), ...parsed.values });
  }
  return { query, rows };
}

export async function dispatchTool(
  root: string,
  name: string,
  input: Record<string, unknown>,
  approved = false,
): Promise<unknown> {
  const native = await tryNativeBridge(name, input, approved);
  if (native.handled) return native.value;
  switch (name) {
    case 'canvas_read':
      return canvasRead(root, input);
    case 'canvas_write_preview':
      return canvasWritePreview(root, input);
    case 'canvas_write':
      return canvasWrite(root, input);
    case 'properties_get':
      return propertiesGet(root, input);
    case 'properties_set':
      return propertiesSet(root, input);
    case 'links_get':
      return linksGet(root, input);
    case 'graph_neighbors': {
      const target = absolute(root, input.path);
      const index = await buildLinkIndex(root);
      return { path: target.relative, neighbors: graphNeighbors(index, target.relative, input.depth) };
    }
    case 'dataview_query':
      return dataviewQuery(root, input);
    default:
      throw new Error(`Unknown Obsidian tool: ${name}`);
  }
}
