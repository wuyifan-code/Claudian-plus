import {
  TOOL_AGENT_OUTPUT,
  TOOL_APPLY_PATCH,
  TOOL_BASH,
  TOOL_EDIT,
  TOOL_GLOB,
  TOOL_GREP,
  TOOL_LS,
  TOOL_MCP,
  TOOL_READ,
  TOOL_SPAWN_AGENT,
  TOOL_TASK,
  TOOL_WEB_FETCH,
  TOOL_WEB_SEARCH,
  TOOL_WRITE,
  TOOL_WRITE_STDIN,
} from '@/core/tools/toolNames';
import {
  resolveActiveTurnDotState,
  resolveToolDotState,
} from '@/shared/cornerDots/toolDotState';

describe('toolDotState', () => {
  it('maps search, read, write, code, and think tools to semantic CornerDots states', () => {
    expect(resolveToolDotState(TOOL_GREP)).toBe('search');
    expect(resolveToolDotState(TOOL_GLOB)).toBe('search');
    expect(resolveToolDotState(TOOL_LS)).toBe('search');
    expect(resolveToolDotState(TOOL_WEB_SEARCH)).toBe('search');

    expect(resolveToolDotState(TOOL_READ)).toBe('read');
    expect(resolveToolDotState(TOOL_WEB_FETCH)).toBe('read');

    expect(resolveToolDotState(TOOL_WRITE)).toBe('write');
    expect(resolveToolDotState(TOOL_EDIT)).toBe('write');
    expect(resolveToolDotState(TOOL_APPLY_PATCH)).toBe('write');

    expect(resolveToolDotState(TOOL_BASH)).toBe('code');
    expect(resolveToolDotState(TOOL_WRITE_STDIN)).toBe('code');

    expect(resolveToolDotState(TOOL_TASK)).toBe('think');
    expect(resolveToolDotState(TOOL_AGENT_OUTPUT)).toBe('think');
    expect(resolveToolDotState(TOOL_SPAWN_AGENT)).toBe('think');
    expect(resolveToolDotState(TOOL_MCP)).toBe('think');
  });

  it('normalizes lowercase and provider-aliased tool names', () => {
    expect(resolveToolDotState('grep_search')).toBe('search');
    expect(resolveToolDotState('view_file')).toBe('read');
    expect(resolveToolDotState('replace_file_content')).toBe('write');
    expect(resolveToolDotState('run_command')).toBe('code');
    expect(resolveToolDotState('unknown_custom_tool')).toBe('think');
    expect(resolveToolDotState('')).toBe('think');
  });

  it('resolves the latest active tool state or falls back to think when idle', () => {
    expect(resolveActiveTurnDotState([])).toBe('think');
    expect(resolveActiveTurnDotState([TOOL_READ, TOOL_WRITE])).toBe('write');
    expect(resolveActiveTurnDotState([TOOL_BASH])).toBe('code');
  });
});
