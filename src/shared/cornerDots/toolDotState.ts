import {
  TOOL_AGENT_OUTPUT,
  TOOL_APPLY_PATCH,
  TOOL_ASK_USER_QUESTION,
  TOOL_BASH,
  TOOL_BASH_OUTPUT,
  TOOL_CLOSE_AGENT,
  TOOL_EDIT,
  TOOL_ENTER_PLAN_MODE,
  TOOL_EXIT_PLAN_MODE,
  TOOL_GLOB,
  TOOL_GREP,
  TOOL_KILL_SHELL,
  TOOL_LIST_MCP_RESOURCES,
  TOOL_LS,
  TOOL_MCP,
  TOOL_NOTEBOOK_EDIT,
  TOOL_READ,
  TOOL_READ_MCP_RESOURCE,
  TOOL_RESUME_AGENT,
  TOOL_SEND_INPUT,
  TOOL_SKILL,
  TOOL_SPAWN_AGENT,
  TOOL_SUBAGENT,
  TOOL_SUBAGENT_LEGACY,
  TOOL_TODO_WRITE,
  TOOL_TOOL_SEARCH,
  TOOL_WAIT,
  TOOL_WAIT_AGENT,
  TOOL_WEB_FETCH,
  TOOL_WEB_SEARCH,
  TOOL_WRITE,
  TOOL_WRITE_STDIN,
} from '../../core/tools/toolNames';
import type { DotState } from './CornerDots';

const EXACT_TOOL_DOT_STATE: Record<string, DotState> = {
  // Search & discovery
  [TOOL_GREP]: 'search',
  [TOOL_GLOB]: 'search',
  [TOOL_LS]: 'search',
  [TOOL_WEB_SEARCH]: 'search',
  [TOOL_TOOL_SEARCH]: 'search',
  [TOOL_LIST_MCP_RESOURCES]: 'search',

  // Reading & fetching
  [TOOL_READ]: 'read',
  [TOOL_READ_MCP_RESOURCE]: 'read',
  [TOOL_WEB_FETCH]: 'read',

  // Writing & editing
  [TOOL_WRITE]: 'write',
  [TOOL_EDIT]: 'write',
  [TOOL_NOTEBOOK_EDIT]: 'write',
  [TOOL_APPLY_PATCH]: 'write',
  [TOOL_TODO_WRITE]: 'write',

  // Command / code execution
  [TOOL_BASH]: 'code',
  [TOOL_BASH_OUTPUT]: 'code',
  [TOOL_KILL_SHELL]: 'code',
  [TOOL_WRITE_STDIN]: 'code',

  // Reasoning / orchestration / planning
  [TOOL_SUBAGENT]: 'think',
  [TOOL_SUBAGENT_LEGACY]: 'think',
  [TOOL_AGENT_OUTPUT]: 'think',
  [TOOL_SPAWN_AGENT]: 'think',
  [TOOL_SEND_INPUT]: 'think',
  [TOOL_WAIT]: 'think',
  [TOOL_WAIT_AGENT]: 'think',
  [TOOL_RESUME_AGENT]: 'think',
  [TOOL_CLOSE_AGENT]: 'think',
  [TOOL_ASK_USER_QUESTION]: 'think',
  [TOOL_ENTER_PLAN_MODE]: 'think',
  [TOOL_EXIT_PLAN_MODE]: 'think',
  [TOOL_SKILL]: 'think',
  [TOOL_MCP]: 'think',
};

const LOWERCASE_ALIASES: Record<string, DotState> = {
  grep: 'search',
  grep_search: 'search',
  glob: 'search',
  find_by_name: 'search',
  ls: 'search',
  list_dir: 'search',
  websearch: 'search',
  web_search: 'search',
  search_web: 'search',
  toolsearch: 'search',

  read: 'read',
  read_file: 'read',
  view_file: 'read',
  webfetch: 'read',
  web_fetch: 'read',

  write: 'write',
  write_file: 'write',
  write_to_file: 'write',
  edit: 'write',
  replace_file_content: 'write',
  multi_replace_file_content: 'write',
  notebookedit: 'write',
  apply_patch: 'write',
  todowrite: 'write',

  bash: 'code',
  shell: 'code',
  pwsh: 'code',
  powershell: 'code',
  run_command: 'code',
  exec_command: 'code',
  command_status: 'code',
  write_stdin: 'code',
  kill_shell: 'code',
};

/** Maps a tool name (normalized or provider-aliased) to its CornerDots semantic state. */
export function resolveToolDotState(toolName: string | undefined | null): DotState {
  if (!toolName) return 'think';
  const trimmed = toolName.trim();
  if (!trimmed) return 'think';

  if (Object.hasOwn(EXACT_TOOL_DOT_STATE, trimmed)) {
    return EXACT_TOOL_DOT_STATE[trimmed];
  }

  const lower = trimmed.toLowerCase();
  if (Object.hasOwn(LOWERCASE_ALIASES, lower)) {
    return LOWERCASE_ALIASES[lower];
  }

  return 'think';
}

/** Resolves the active CornerDots state from an ordered list of currently running tool names. */
export function resolveActiveTurnDotState(activeToolNames: Iterable<string>): DotState {
  let latest: string | null = null;
  for (const name of activeToolNames) {
    latest = name;
  }
  return latest ? resolveToolDotState(latest) : 'think';
}
