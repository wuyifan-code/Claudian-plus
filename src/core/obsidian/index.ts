export type {
  Box,
  CanvasNeighborWritePlanOptions,
  CanvasNeighborWritePlanResult,
} from './canvasNeighborPlan';
export {
  buildCanvasNeighborWritePlan,
  checkAABBCollision,
  findNonCollidingSlot,
} from './canvasNeighborPlan';
export type {
  CanvasWriteCommitResult,
  CanvasWriteUndoResult,
} from './CanvasWriteHistory';
export {
  CanvasWriteHistory,
  commitCanvasWrite,
  getCanvasWriteHistory,
  undoLastCanvasWrite,
} from './CanvasWriteHistory';
export type {
  ObsidianGraphNeighbor,
  ObsidianLinkSource,
  ObsidianLinksResult,
  ObsidianLinkTarget,
} from './links';
export { buildObsidianGraphNeighbors, buildObsidianLinks } from './links';
export type {
  CanvasData,
  CanvasEdge,
  CanvasEdgeOperation,
  CanvasNode,
  CanvasNodeOperation,
  CanvasReadResult,
  CanvasWritePlan,
  FrontmatterRecord,
  PropertiesReadResult,
  PropertiesSetOperation,
} from './ObsidianContextService';
export {
  applyCanvasWritePlan,
  cloneCanvasData,
  commitCanvasWritePlan,
  diffCanvasWritePlan,
  diffPropertiesWrite,
  normalizeCanvasRelativePath,
  readCanvas,
  readProperties,
  serializeCanvasData,
  writeProperties,
} from './ObsidianContextService';
export type {
  ObsidianToolBridgeError,
  ObsidianToolBridgeHandle,
  ObsidianToolBridgeRequest,
  ObsidianToolBridgeResponse,
  ObsidianToolBridgeSuccess,
} from './ObsidianToolBridge';
export { ObsidianToolBridge } from './ObsidianToolBridge';
export type {
  ObsidianApprovedPropertiesWriteResult,
  ObsidianCanvasPreviewResult,
  ObsidianGraphNeighborsToolResult,
  ObsidianInteractiveWriteResult,
  ObsidianLinksToolResult,
} from './obsidianToolKernel';
export {
  executeObsidianCanvasRead,
  executeObsidianCanvasUndo,
  executeObsidianCanvasWriteApproved,
  executeObsidianCanvasWriteInteractive,
  executeObsidianCanvasWritePreview,
  executeObsidianDataviewQuery,
  executeObsidianGraphNeighbors,
  executeObsidianLinksGet,
  executeObsidianPropertiesGet,
  executeObsidianPropertiesSetApproved,
  executeObsidianPropertiesSetInteractive,
  executeObsidianVaultSearch,
  formatObsidianToolJson,
  isTemplateVaultPath,
  MAX_OBSIDIAN_TOOL_RESULT_CHARS,
  MAX_OBSIDIAN_WRITE_OPERATIONS,
  NativeToolUnavailableError,
  parseCanvasWritePlan,
  parsePropertiesOperation,
  requestObsidianWriteApproval,
  requireNonEmptyString,
  requireVaultRelativePath,
} from './obsidianToolKernel';
export type {
  VaultSearchNoteResult,
  VaultSearchOptions,
  VaultSearchResponse,
} from './vaultSearch';
export { searchVaultNotes } from './vaultSearch';
