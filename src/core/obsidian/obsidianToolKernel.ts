import type { App } from 'obsidian';

import { isRecord } from '../../utils/guards';
import type { ApprovalCallback, ApprovalDecision } from '../runtime/types';
import {
  type CanvasWriteCommitResult,
  type CanvasWriteUndoResult,
  commitCanvasWrite,
  undoLastCanvasWrite,
} from './CanvasWriteHistory';
import {
  buildObsidianGraphNeighbors,
  buildObsidianLinks,
  type ObsidianGraphNeighbor,
  type ObsidianLinksResult,
} from './links';
import {
  applyCanvasWritePlan,
  type CanvasData,
  type CanvasEdgeOperation,
  type CanvasNodeOperation,
  type CanvasWritePlan,
  commitCanvasWritePlan,
  diffCanvasWritePlan,
  diffPropertiesWrite,
  type PropertiesReadResult,
  type PropertiesSetOperation,
  readCanvas,
  readProperties,
  writeProperties,
} from './ObsidianContextService';
import { searchVaultNotes, type VaultSearchResponse } from './vaultSearch';

export const MAX_OBSIDIAN_TOOL_RESULT_CHARS = 60_000;
export const MAX_OBSIDIAN_WRITE_OPERATIONS = 100;

export class NativeToolUnavailableError extends Error {
  readonly code = 'NATIVE_UNAVAILABLE';
}

export interface ObsidianCanvasPreviewResult {
  path: string;
  preview: true;
  diff: string;
  nodeCountBefore: number;
  nodeCountAfter: number;
  edgeCountBefore: number;
  edgeCountAfter: number;
}

export interface ObsidianInteractiveWriteResult {
  path: string;
  applied: true;
  diff: string;
}

export interface ObsidianApprovedPropertiesWriteResult {
  path: string;
  applied: true;
}

export interface ObsidianLinksToolResult extends ObsidianLinksResult {
  path: string;
}

export interface ObsidianGraphNeighborsToolResult {
  path: string;
  neighbors: ObsidianGraphNeighbor[];
}

export function requireNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${field} must be a non-empty string.`);
  }
  return value.trim();
}

/** Reject host paths and traversal before calling any Obsidian vault API. */
export function requireVaultRelativePath(value: unknown, field = 'path'): string {
  const raw = requireNonEmptyString(value, field).replace(/\\/g, '/');
  if (
    raw.startsWith('/')
    || /^[A-Za-z]:\//.test(raw)
    || raw.startsWith('\\')
    || raw.split('/').some(segment => segment === '..')
    || raw.includes('\0')
  ) {
    throw new Error(`${field} must be a relative path inside the current vault.`);
  }
  const normalized = raw.replace(/^\.\//, '').replace(/\/+/g, '/');
  if (!normalized) {
    throw new Error(`${field} must not be empty.`);
  }
  return normalized;
}

export function isTemplateVaultPath(filePath: string): boolean {
  return filePath.split('/').some(segment => segment.toLowerCase() === 'templates');
}

function isCanvasNodeOperation(value: unknown): value is CanvasNodeOperation {
  return isRecord(value)
    && (value.action === 'add' || value.action === 'update' || value.action === 'delete')
    && isRecord(value.node)
    && typeof value.node.id === 'string';
}

function isCanvasEdgeOperation(value: unknown): value is CanvasEdgeOperation {
  return isRecord(value)
    && (value.action === 'add' || value.action === 'delete')
    && isRecord(value.edge)
    && typeof value.edge.id === 'string'
    && typeof value.edge.fromNode === 'string'
    && typeof value.edge.toNode === 'string';
}

export function parseCanvasWritePlan(value: unknown): CanvasWritePlan {
  if (!isRecord(value)) {
    throw new Error('plan must be an object.');
  }
  const nodeOps = value.nodeOps ?? [];
  const edgeOps = value.edgeOps ?? [];
  if (!Array.isArray(nodeOps) || !nodeOps.every(isCanvasNodeOperation)) {
    throw new Error('nodeOps must be an array of valid Canvas node operations.');
  }
  if (!Array.isArray(edgeOps) || !edgeOps.every(isCanvasEdgeOperation)) {
    throw new Error('edgeOps must be an array of valid Canvas edge operations.');
  }
  if (nodeOps.length + edgeOps.length > MAX_OBSIDIAN_WRITE_OPERATIONS) {
    throw new Error(`Canvas write is limited to ${MAX_OBSIDIAN_WRITE_OPERATIONS} operations per call.`);
  }
  return { nodeOps, edgeOps };
}

export function parsePropertiesOperation(value: Record<string, unknown>): PropertiesSetOperation {
  const operation: PropertiesSetOperation = {};
  if (value.set !== undefined) {
    if (!isRecord(value.set)) {
      throw new Error('set must be an object.');
    }
    operation.set = value.set;
  }
  if (value.delete !== undefined) {
    const keys = value.delete;
    if (!Array.isArray(keys) || !keys.every((item): item is string => typeof item === 'string')) {
      throw new Error('delete must be an array of property names.');
    }
    operation.delete = keys;
  }
  if (!operation.set && !operation.delete) {
    throw new Error('Provide at least one property to set or delete.');
  }
  return operation;
}

export function formatObsidianToolJson(
  value: unknown,
  maxChars = MAX_OBSIDIAN_TOOL_RESULT_CHARS,
): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(value, null, 2) ?? 'null';
  } catch {
    serialized = String(value);
  }
  return serialized.length <= maxChars
    ? serialized
    : `${serialized.slice(0, maxChars)}\n... [result truncated]`;
}

export async function requestObsidianWriteApproval(
  approval: ApprovalCallback | null | undefined,
  toolName: string,
  input: Record<string, unknown>,
  description: string,
): Promise<ApprovalDecision> {
  if (!approval) {
    return 'deny';
  }
  return approval(toolName, input, description, {
    decisionOptions: [
      { label: 'Allow once', value: 'allow-once', decision: 'allow' },
      { label: 'Always allow', value: 'allow-always', decision: 'allow-always' },
      { label: 'Deny', value: 'deny', decision: 'deny' },
    ],
  });
}

export async function executeObsidianCanvasRead(
  app: App,
  rawPath: unknown,
): Promise<CanvasData> {
  const safePath = requireVaultRelativePath(rawPath);
  return (await readCanvas(app.vault, safePath)).data;
}

export async function executeObsidianCanvasWritePreview(
  app: App,
  rawPath: unknown,
  rawPlan: unknown,
): Promise<ObsidianCanvasPreviewResult> {
  const safePath = requireVaultRelativePath(rawPath);
  const plan = parseCanvasWritePlan(rawPlan);
  const current = (await readCanvas(app.vault, safePath)).data;
  const updated = applyCanvasWritePlan(current, plan);
  return {
    path: safePath,
    preview: true,
    diff: diffCanvasWritePlan(current, plan),
    nodeCountBefore: current.nodes.length,
    nodeCountAfter: updated.nodes.length,
    edgeCountBefore: current.edges.length,
    edgeCountAfter: updated.edges.length,
  };
}

export async function executeObsidianCanvasWriteApproved(
  app: App,
  rawPath: unknown,
  rawPlan: unknown,
): Promise<CanvasWriteCommitResult> {
  const safePath = requireVaultRelativePath(rawPath);
  const plan = parseCanvasWritePlan(rawPlan);
  const current = (await readCanvas(app.vault, safePath)).data;
  return commitCanvasWrite(app.vault, safePath, plan, current);
}

export async function executeObsidianCanvasWriteInteractive(
  app: App,
  getApproval: () => ApprovalCallback | null,
  rawPath: unknown,
  rawPlan: unknown,
  approvalInput?: Record<string, unknown>,
): Promise<ObsidianInteractiveWriteResult> {
  const safePath = requireVaultRelativePath(rawPath);
  const plan = parseCanvasWritePlan(rawPlan);
  const current = (await readCanvas(app.vault, safePath)).data;
  const diff = diffCanvasWritePlan(current, plan);
  const decision = await requestObsidianWriteApproval(
    getApproval(),
    'obsidian.canvas_write',
    approvalInput ?? { path: safePath, plan: rawPlan },
    diff,
  );
  if (decision !== 'allow' && decision !== 'allow-always') {
    throw new Error('Canvas write was not approved.');
  }
  // Validate the complete plan before writing, including node/edge references.
  applyCanvasWritePlan(current, plan);
  await commitCanvasWritePlan(app, safePath, plan, current);
  return { path: safePath, applied: true, diff };
}

export async function executeObsidianCanvasUndo(
  app: App,
  rawPath: unknown,
): Promise<CanvasWriteUndoResult> {
  const safePath = requireVaultRelativePath(rawPath);
  return undoLastCanvasWrite(app.vault, safePath);
}

export function executeObsidianPropertiesGet(
  app: App,
  rawPath: unknown,
): PropertiesReadResult {
  const safePath = requireVaultRelativePath(rawPath);
  return readProperties(app, safePath);
}

export async function executeObsidianPropertiesSetApproved(
  app: App,
  rawPath: unknown,
  rawInput: Record<string, unknown>,
): Promise<ObsidianApprovedPropertiesWriteResult> {
  const safePath = requireVaultRelativePath(rawPath);
  if (isTemplateVaultPath(safePath)) {
    throw new Error('Properties writes are disabled inside templates/.');
  }
  const operation = parsePropertiesOperation(rawInput);
  await writeProperties(app, safePath, operation);
  return { path: safePath, applied: true };
}

export async function executeObsidianPropertiesSetInteractive(
  app: App,
  getApproval: () => ApprovalCallback | null,
  rawPath: unknown,
  rawInput: Record<string, unknown>,
  approvalInput?: Record<string, unknown>,
): Promise<ObsidianInteractiveWriteResult> {
  const safePath = requireVaultRelativePath(rawPath);
  if (isTemplateVaultPath(safePath)) {
    throw new Error('Properties writes are disabled inside templates/.');
  }
  const operation = parsePropertiesOperation(rawInput);
  const current = readProperties(app, safePath);
  const diff = diffPropertiesWrite(safePath, current.frontmatter, operation);
  const decision = await requestObsidianWriteApproval(
    getApproval(),
    'obsidian.properties_set',
    approvalInput ?? { path: safePath, set: rawInput.set, delete: rawInput.delete },
    diff,
  );
  if (decision !== 'allow' && decision !== 'allow-always') {
    throw new Error('Properties write was not approved.');
  }
  await writeProperties(app, safePath, operation);
  return { path: safePath, applied: true, diff };
}

export function executeObsidianLinksGet(
  app: App,
  rawPath: unknown,
): ObsidianLinksToolResult {
  const safePath = requireVaultRelativePath(rawPath);
  if (!app.vault.getAbstractFileByPath(safePath)) {
    throw new Error(`File not found in vault: ${safePath}`);
  }
  return { path: safePath, ...buildObsidianLinks(app, safePath) };
}

export function executeObsidianGraphNeighbors(
  app: App,
  rawPath: unknown,
  requestedDepth: unknown,
): ObsidianGraphNeighborsToolResult {
  const safePath = requireVaultRelativePath(rawPath);
  if (!app.vault.getAbstractFileByPath(safePath)) {
    throw new Error(`File not found in vault: ${safePath}`);
  }
  return { path: safePath, neighbors: buildObsidianGraphNeighbors(app, safePath, requestedDepth) };
}

export async function executeObsidianDataviewQuery(
  app: App,
  rawQuery: unknown,
): Promise<unknown> {
  const query = requireNonEmptyString(rawQuery, 'query');
  const pluginManager = (app as App & { plugins?: { getPlugin?: (id: string) => unknown } }).plugins;
  const dataview = pluginManager?.getPlugin?.('dataview') as {
    api?: { query?: (dql: string) => Promise<unknown> };
  } | null;
  if (!dataview?.api?.query) {
    throw new NativeToolUnavailableError('Dataview is not installed or its API is unavailable.');
  }
  return dataview.api.query(query);
}

export async function executeObsidianVaultSearch(
  app: App,
  rawQuery: unknown,
  rawLimit?: unknown,
): Promise<VaultSearchResponse> {
  const query = requireNonEmptyString(rawQuery, 'query');
  const limit = typeof rawLimit === 'number' ? rawLimit : undefined;
  return searchVaultNotes(app, query, { limit });
}
