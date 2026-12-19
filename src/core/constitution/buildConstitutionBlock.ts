import type { ConstitutionSnapshot } from './ConstitutionStore';

export interface BuildConstitutionBlockOptions {
  includeMemory?: boolean;
}

/**
 * Serializes a read-only constitution snapshot into a canonical `<agent_constitution>`
 * block for injection via provider-native system/persona/first-turn channels.
 */
export function buildConstitutionBlock(
  snapshot: ConstitutionSnapshot,
  options: BuildConstitutionBlockOptions = {},
): string | null {
  const includeMemory = options.includeMemory !== false;

  const soul = snapshot.soul.content.trim();
  const rules = snapshot.rules.content.trim();
  const memory = includeMemory ? snapshot.memory.content.trim() : '';

  if (!soul && !rules && !memory) {
    return null;
  }

  const isTruncated = snapshot.soul.truncated
    || snapshot.rules.truncated
    || (includeMemory && snapshot.memory.truncated);

  const attrs = [
    `folder="${snapshot.folder}"`,
    `hash="${snapshot.hash}"`,
    ...(isTruncated ? ['truncated="true"'] : []),
  ];

  const lines: string[] = [`<agent_constitution ${attrs.join(' ')}>`];

  if (soul) {
    lines.push('<soul>', soul, '</soul>');
  }
  if (rules) {
    lines.push('<rules>', rules, '</rules>');
  }
  if (memory) {
    lines.push('<memory>', memory, '</memory>');
  }

  lines.push('</agent_constitution>');
  return lines.join('\n');
}
